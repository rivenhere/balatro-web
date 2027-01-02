/*
 * leaderboard.js — leaderboard popup: local PK board and opt-in public online board, each with
 * ante-run and progress (career) boards; nickname rename, online join/leave, score/progress upload
 * and the "Unlock All" cheat-profile exclusion. Local board writes to /api/local/* on the same
 * server; online board writes to LB_API only after the player opts in.
 */
import { t, esc, uiRoot, fmtScore, record, showOnlineDialog } from './core.js';
import { LB_API, LB_LOCAL_BASE, getLocalBoardReady, isOnlineJoined, setOnlineJoined, deviceCid, getLbName, setLbName, isLocalAccount, onlineUrl, isOnlineBoardEnabled } from './player.js';
import { showPrivacy } from './privacy.js';

// Online board data source: the online leaderboard server (LB_API, default https://balatro.025060.xyz):
//   GET/POST /api/leaderboard → {ok,top:[...]} / submit a score {ok,rank,...}
//   GET/POST /api/progress    → {ok,players:[...]} / sync progress {ok}
//   GET /api/name · POST /api/rename · POST /api/leave · POST /api/feedback
// The local PK board is served separately by the shared local server (self-hosted / self-deployed) under /api/local/*;
// the two boards never fall back to each other; the local tab appears only if /api/local/status responds.
// The player name lives in browser localStorage and is uploaded along with scores.

var lbSeq = 0; // tab-switch race guard (shared by the progress and ante-run boards)
var cheatProfile = false; // current profile used "Unlock All": excluded from all four boards, no score/progress uploads

// ---- pending upload queue (pending_queue.js): transient failures replay on a later load ----
function queueOpts() {
  return {
    targets: {
      local: {
        leaderboard: LB_LOCAL_BASE + '/api/local/leaderboard',
        progress: LB_LOCAL_BASE + '/api/local/progress',
      },
      online: {
        leaderboard: onlineUrl('/leaderboard'),
        progress: onlineUrl('/progress'),
      },
    },
    getIdentity: function () {
      return { cid: deviceCid(), name: getLbName() || t('common.unknownJoker') };
    },
  };
}
function queueAdd(kind, payload, target) {
  try { if (window.BalatroPendingQueue) window.BalatroPendingQueue.add(kind, payload, target); } catch (_) { }
}
function queueFlush() {
  try { if (window.BalatroPendingQueue) window.BalatroPendingQueue.flush(queueOpts()).catch(function () { }); } catch (_) { }
}
/** Replay uploads queued by previous sessions (called once at page load). */
export function replayQueuedUploads() {
  queueFlush();
}

// Cheat-profile notice bar (follows the UI language; applyUiLanguage reopens the popup via openLeaderboard)
function updateCheatNote() {
  var el = document.getElementById('lb-cheat-note');
  if (el) {
    el.textContent = t('lb.cheatNote');
    el.hidden = !cheatProfile;
  }
}

function ensureLeaderboardUI() {
  if (document.getElementById('lb-backdrop')) return;
  var backdrop = document.createElement('div');
  backdrop.id = 'lb-backdrop';
  // Four boards = source (local PK / online) × content (ante runs / progress)
  // Local PK is added dynamically once the shared local service is detected; online exists but requires opt-in
  var tabsHtml = '<button class="lb-tab active" data-tab="online">' + t('lb.tabOnline') + '</button>';
  backdrop.innerHTML =
    '<div class="lb-frame">' +
      '<div class="lb-panel">' +
        '<div id="lb-tabs">' + tabsHtml + '</div>' +
        '<div id="lb-subtabs">' +
          '<button class="lb-subtab active" data-kind="runs">' + t('lb.subRuns') + '</button>' +
          '<button class="lb-subtab" data-kind="career">' + t('lb.subCareer') + '</button>' +
        '</div>' +
        '<div id="lb-name-row">' +
          '<input id="lb-name" maxlength="20" placeholder="' + t('lb.namePh') + '">' +
          '<button id="lb-rename">' + t('lb.rename') + '</button>' +
          '<button id="lb-privacy">' + t('lb.privacy') + '</button>' +
        '</div>' +
        '<div id="lb-online-row">' +
          '<span id="lb-online-state"></span>' +
          '<button id="lb-online-toggle"></button>' +
        '</div>' +
        '<div class="lb-cheat-note" id="lb-cheat-note" hidden></div>' +
        '<div id="lb-list"></div>' +
        '<div class="lb-mebest" id="lb-me" hidden></div>' +
        '<button id="lb-back">' + t('common.back') + '</button>' +
      '</div>' +
    '</div>';
  uiRoot().appendChild(backdrop);

  backdrop.addEventListener('pointerdown', function (e) { backdrop._pressOnSelf = e.target === backdrop; });
  backdrop.addEventListener('click', function (e) { if (e.target === backdrop && backdrop._pressOnSelf && document.elementFromPoint(e.clientX, e.clientY) === backdrop) hideLeaderboard(); });
  document.getElementById('lb-back').addEventListener('click', hideLeaderboard);
  // Rename triggers from the button, Enter in the input, or blur change; the 7-day cooldown is only stamped when the server accepts
  // (an older version stamped on rename 404 too, locking players out for 7 days — fixed: no stamp on 404/offline)
  function applyRename(inputEl) {
    var oldName = getLbName();
    var newName = (inputEl.value || '').trim();
    if (!newName) { inputEl.value = oldName; return; } // empty → keep the old name
    if (newName === oldName) return;
    if (/[<>&"'`]/.test(newName)) {
      showLbToast(t('lb.nameInvalid'));
      inputEl.value = oldName;
      return;
    }
    // Self-hosted account mode: the account nickname is the single source of truth for both boards;
    // rename through the local account endpoint (cooldown + online name forwarding are server-side).
    if (isLocalAccount()) {
      fetch(LB_LOCAL_BASE + '/api/local/session/nickname', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nickname: newName })
      }).then(function (r) {
        return r.json().then(function (j) { return { ok: r.ok, j: j || {} }; });
      }).then(function (res) {
        var j = res.j;
        if (res.ok && j.ok) {
          try { localStorage.setItem('balatro_lb_renamed_at', String(Date.now())); } catch (_) { }
          setLbName(newName);
          inputEl.value = newName;
          loadLbTab();
          showLbToast(t('pf.renameDone'));
          return;
        }
        inputEl.value = oldName;
        if (j.error === 'rename cooldown') showLbToast(t('pf.renameCooldown', { d: j.remain_days || 1 }));
        else if (j.error === 'nickname taken') showLbToast(t('lb.nameTaken'));
        else if (j.error === 'online name taken') showLbToast(t('pf.errOnlineTaken'));
        else if (j.error === 'invalid name') showLbToast(t('lb.nameInvalid'));
        else if (j.error === 'online unavailable') showLbToast(t('pf.errOnlineDown'));
        else showLbToast(t('common.unknownError'));
      }).catch(function () {
        inputEl.value = oldName;
        showLbToast(t('pf.errOnlineDown'));
      });
      return;
    }
    var week = 7 * 24 * 3600 * 1000;
    var lastRen = 0;
    try { lastRen = Number(localStorage.getItem('balatro_lb_renamed_at')) || 0; } catch (_) { }
    if (Date.now() - lastRen < week) {
      showLbToast(t('lb.renameCooldown', { d: Math.ceil((week - (Date.now() - lastRen)) / 86400000) }));
      inputEl.value = oldName;
      return;
    }
    // Rename first asks the online server whether the name is taken: reject if so, otherwise continue; if unreachable, allow the local rename (online is opt-in)
    function proceedRename() {
      var done = function () {
        try { localStorage.setItem('balatro_lb_renamed_at', String(Date.now())); } catch (_) { }
        setLbName(newName);
        loadLbTab();
        showLbToast(t('lb.renameOk'));
      };
      var prevSub = '';
      try { prevSub = localStorage.getItem('balatro_lb_lastsub') || ''; } catch (_) { }
      if (!prevSub || !deviceCid()) { done(); return; } // never uploaded: nothing to migrate server-side, rename directly
      try {
        fetch(onlineUrl('/rename'), {
          method: 'POST',
          body: JSON.stringify({ cid: deviceCid(), old: prevSub, new: newName })
        }).then(function (r) { return r.json(); }).then(function (j) {
          if (j && j.ok) {
            done();
          } else if (j && j.error === 'rename cooldown') {
            showLbToast(t('lb.renameCooldown', { d: Math.ceil((j.remainMs || 0) / 86400000) }));
            inputEl.value = oldName;
          } else {
            // not found = old nickname has no server data, no migration needed; other errors also allow the local rename
            done();
          }
        }).catch(function () {
          done(); // offline: local rename applies; the next submission is attributed by cid
        });
      } catch (_) {
        done();
      }
    }
    try {
      fetch(onlineUrl('/name?name=' + encodeURIComponent(newName)), { cache: 'no-cache' })
        .then(function (r) { return r.json(); })
        .then(function (j) {
          if (j && j.ok && j.exists) {
            showLbToast(t('lb.nameTaken'));
            inputEl.value = oldName;
            return;
          }
          proceedRename();
        })
        .catch(function () { proceedRename(); }); // online server unreachable: online is opt-in, allow the local rename
    } catch (_) {
      proceedRename();
    }
  }
  var nameInput = document.getElementById('lb-name');
  nameInput.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') { e.preventDefault(); applyRename(nameInput); }
  });
  document.getElementById('lb-rename').addEventListener('click', function () {
    applyRename(nameInput);
  });
  nameInput.addEventListener('change', function () { applyRename(nameInput); });
  document.getElementById('lb-privacy').addEventListener('click', showPrivacy);
  document.getElementById('lb-online-toggle').addEventListener('click', function () {
    if (isOnlineJoined()) confirmLeaveOnline(); else confirmJoinOnline();
  });
  refreshOnlineRow();
  // Auto refresh every 10 minutes while the popup is open, replacing a refresh button
  setInterval(function () {
    var bd = document.getElementById('lb-backdrop');
    if (bd && bd.classList.contains('show')) loadLbTab();
  }, 10 * 60 * 1000);
  // Event delegation so the dynamically inserted "Local PK" main tab works automatically
  document.getElementById('lb-tabs').addEventListener('click', function (e) {
    var btn = e.target.closest('.lb-tab');
    if (!btn) return;
    Array.prototype.forEach.call(document.querySelectorAll('.lb-tab'), function (b) {
      b.classList.toggle('active', b === btn);
    });
    refreshOnlineRow();
    loadLbTab();
  });
  document.getElementById('lb-subtabs').addEventListener('click', function (e) {
    var btn = e.target.closest('.lb-subtab');
    if (!btn) return;
    Array.prototype.forEach.call(document.querySelectorAll('.lb-subtab'), function (b) {
      b.classList.toggle('active', b === btn);
    });
    refreshOnlineRow();
    loadLbTab();
  });
}

// Show the "Local PK" main tab only when the shared local service is detected (switch to it on first discovery).
// The online tab is hidden when the server switched the public online board off.
function syncLocalTab(ok) {
  var tabs = document.getElementById('lb-tabs');
  if (!tabs) return;
  var btn = tabs.querySelector('.lb-tab[data-tab="local"]');
  var onlineBtn = tabs.querySelector('.lb-tab[data-tab="online"]');
  var onlineOn = isOnlineBoardEnabled();
  if (onlineBtn) onlineBtn.style.display = onlineOn ? '' : 'none';
  if (ok && !btn) {
    btn = document.createElement('button');
    btn.className = 'lb-tab';
    btn.setAttribute('data-tab', 'local');
    btn.textContent = t('lb.tabLocal');
    tabs.insertBefore(btn, tabs.firstChild);
    Array.prototype.forEach.call(tabs.querySelectorAll('.lb-tab'), function (b) {
      b.classList.toggle('active', b === btn);
    });
  } else if (!ok && btn) {
    btn.remove();
    if (onlineBtn && onlineOn) onlineBtn.classList.add('active');
  } else if (!ok && !btn && !onlineOn) {
    // No local board and no public online board: leave nothing selected (loadLbTab shows the notice)
    Array.prototype.forEach.call(tabs.querySelectorAll('.lb-tab'), function (b) {
      b.classList.remove('active');
    });
  }
  refreshOnlineRow();
}

// Source: local (shared local board service, e.g. self-hosted server) / online (opt-in public board)
function currentLbTab() {
  var btn = document.querySelector('.lb-tab.active');
  return btn ? btn.getAttribute('data-tab') : 'online';
}

// Content: runs (ante runs) / career (progress board)
function currentLbKind() {
  var btn = document.querySelector('.lb-subtab.active');
  return btn ? btn.getAttribute('data-kind') : 'runs';
}

function loadLbTab() {
  var src = currentLbTab();
  var kind = currentLbKind();
  if (!isOnlineBoardEnabled() && src === 'online') {
    // Public online board switched off by this server: never contact it, show a notice instead
    ++lbSeq;
    var list = document.getElementById('lb-list');
    if (list) list.innerHTML = '<div class="lb-empty">' + t('lb.onlineDisabled') + '</div>';
    lbSetMe('', '', '');
    return;
  }
  if (src === 'online' && !isOnlineJoined()) {
    showOnlineGate(kind);
    return;
  }
  if (kind === 'career') loadCareerBoard(src);
  else if (src === 'local') loadLocalBoard();
  else loadOnlineBoard();
}

// When not joined to the online board: both online sub-tabs only show guidance and never contact the online server
function showOnlineGate(kind) {
  ++lbSeq;
  var list = document.getElementById('lb-list');
  if (!list) return;
  var meName = getLbName().trim();
  list.innerHTML = '<div class="lb-empty">' + t('lb.gate1') +
    (kind === 'career' ? t('lb.gate2Career') : t('lb.gate2Runs')) + t('lb.gate2Suffix') +
    t('lb.gate3', { join: t('lb.joinOnline') }) + '</div>';
  lbSetMe('', '', meName);
}

function refreshOnlineRow() {
  var row = document.getElementById('lb-online-row');
  var st = document.getElementById('lb-online-state');
  var btn = document.getElementById('lb-online-toggle');
  if (!row || !st || !btn) return;
  // The join/leave toggle belongs to the online board only and is hidden on the Local PK tab
  row.hidden = currentLbTab() !== 'online' || !isOnlineBoardEnabled();
  var joined = isOnlineJoined();
  st.textContent = joined ? t('lb.joined') : t('lb.notJoined');
  btn.textContent = joined ? t('lb.leaveOnline') : t('lb.joinOnline');
}

function confirmJoinOnline() {
  showOnlineDialog(t('lb.joinOnline'),
    t('lb.joinDesc'),
    [
      { label: t('lb.joinConfirm'), onClick: function () {
        setOnlineJoined(true);
        refreshOnlineRow();
        showLbToast(t('lb.joinToast'));
        loadLbTab();
      }},
      { label: t('lb.joinLater'), onClick: null }
    ]);
}

function confirmLeaveOnline() {
  showOnlineDialog(t('lb.leaveOnline'),
    t('lb.leaveDesc'),
    [
      { label: t('lb.keepScores'), onClick: function () {
        setOnlineJoined(false);
        refreshOnlineRow();
        showLbToast(t('lb.leaveToastKeep'));
        loadLbTab();
      }},
      { label: t('lb.delScores'), onClick: function () {
        // Backend deletes online scores by cloud ID: POST /api/leave
        fetch(onlineUrl('/leave'), {
          method: 'POST',
          body: JSON.stringify({ cid: deviceCid(), name: getLbName(), deleteScores: true })
        }).then(function (r) { return r.json(); }).then(function (j) {
          setOnlineJoined(false);
          refreshOnlineRow();
          showLbToast(j && j.ok ? t('lb.leaveToastDelOk') : t('lb.leaveToastDelFail'));
          loadLbTab();
        }).catch(function () {
          setOnlineJoined(false);
          refreshOnlineRow();
          showLbToast(t('lb.leaveToastOffline'));
          loadLbTab();
        });
      }},
      { label: t('common.cancel'), onClick: null }
    ]);
}

function hideLeaderboard() {
  var bd = document.getElementById('lb-backdrop');
  if (bd) bd.classList.remove('show');
}

/* Bottom personal-best bar: Me | nickname | best score | current rank (same layout as huarong renderMe) */
function lbSetMe(scoreTxt, rankTxt, meName) {
  var meEl = document.getElementById('lb-me');
  if (!meEl) return;
  if (!meName || !rankTxt) { meEl.hidden = true; return; }
  meEl.innerHTML = '<span class="lb-rank">' + t('common.me') + '</span>' +
    '<span class="lb-name"></span>' +
    (scoreTxt != null ? '<span class="lb-s1">' + scoreTxt + '</span>' : '') +
    '<span class="lb-s2">' + rankTxt + '</span>';
  var span = meEl.querySelector('.lb-name');
  if (span) span.textContent = meName;
  meEl.hidden = false;
}

function renderRuns(rows, meName, extra) {
  var list = document.getElementById('lb-list');
  if (!rows.length) {
    list.innerHTML = '<div class="lb-empty">' + t('runs.empty') + '</div>';
    lbSetMe('', '', meName);
    return;
  }
  var html = '<table class="lb-table"><thead><tr>' +
    '<th>#</th><th>' + t('runs.thPlayer') + '</th><th>' + t('runs.thScore') + '</th><th>' + t('runs.thAnte') + '</th><th>' + t('runs.thMoney') + '</th><th>' + t('runs.thDeck') + '</th><th>' + t('runs.thResult') + '</th><th>' + t('runs.thDate') + '</th>' +
    '</tr></thead><tbody>';
  // Show ten rows (mirrors huarong hr-lb.js render: at most 10 rows, padded with placeholder rows)
  var shown = Math.min(rows.length, 10);
  for (var i = 0; i < shown; i++) {
    var r = rows[i];
    var d = r.ts ? new Date(Number(r.ts)) : (r.date ? new Date(r.date) : null);
    var dateStr = d && !isNaN(d.getTime()) ? d.toISOString().slice(0, 10) : '';
    html += '<tr' + (r.win ? ' class="lb-win"' : '') + '>' +
      '<td class="lb-rank-' + Math.min(i + 1, 3) + '">' + (i + 1) + '</td>' +
      '<td>' + esc(r.name || t('common.unknownJoker')) + '</td>' +
      '<td class="lb-score">' + fmtScore(r.score) + '</td>' +
      '<td class="lb-ante">' + esc(r.ante) + '</td>' +
      '<td class="lb-money">$' + esc(r.dollars) + '</td>' +
      '<td>' + esc(r.deck || '-') + '</td>' +
      '<td>' + (r.win ? t('runs.win') : t('runs.lose')) + '</td>' +
      '<td>' + dateStr + '</td>' +
    '</tr>';
  }
  for (var g = shown; g < 10; g++) {
    html += '<tr class="lb-ghost">' +
      '<td class="lb-rank-1">' + (g + 1) + '</td>' +
      '<td></td><td></td><td></td><td></td><td></td><td></td><td></td>' +
    '</tr>';
  }
  html += '</tbody></table>';
  list.innerHTML = html;
  // Bottom personal best: take the rank from the board if listed; otherwise use the server's meRank (with top X%)
  if (!meName) { lbSetMe('', '', meName); return; }
  var meIdx = -1;
  for (var j = 0; j < rows.length; j++) {
    if (rows[j].name === meName) { meIdx = j; break; }
  }
  var best = meIdx >= 0 ? rows[meIdx].score
    : (extra && extra.me && extra.me.score != null ? extra.me.score : null);
  var rankTxt;
  if (meIdx >= 0) {
    rankTxt = '#' + (meIdx + 1);
  } else if (extra && extra.meRank) {
    var total = extra.total || extra.meRank;
    rankTxt = t('runs.rankExpr', { rank: extra.meRank, pct: Math.max(1, Math.ceil(extra.meRank / total * 100)) });
  } else {
    rankTxt = t('runs.noRankYet');
  }
  lbSetMe(best != null ? fmtScore(best) : '—', rankTxt, meName);
}

// Local board - ante runs (present whenever the local service is detected): reads /api/local/leaderboard
function loadLocalBoard() {
  var list = document.getElementById('lb-list');
  if (!list) return;
  list.innerHTML = '<div class="lb-loading">' + t('common.loading') + '</div>';
  var meName = getLbName().trim();
  var seq = ++lbSeq;
  fetch(LB_LOCAL_BASE + '/api/local/leaderboard', { cache: 'no-cache' })
    .then(function (r) { return r.json(); })
    .then(function (res) {
      if (seq !== lbSeq) return;
      var rows = Array.isArray(res) ? res : (res && Array.isArray(res.top) ? res.top : []);
      renderRuns(rows, meName, null);
    })
    .catch(function (err) {
      if (seq !== lbSeq) return;
      list.innerHTML = '<div class="lb-empty">' + t('local.fail') + esc(err && err.message ? err.message : err) + '</div>';
      lbSetMe('', '', meName);
    });
}

// Online board - ante runs (opt-in): shows guidance until joined, only then queries the online server
function loadOnlineBoard() {
  var list = document.getElementById('lb-list');
  if (!list) return;
  var meName = getLbName().trim();
  if (!isOnlineJoined()) {
    showOnlineGate('runs');
    return;
  }
  list.innerHTML = '<div class="lb-loading">' + t('common.loading') + '</div>';
  var seq = ++lbSeq;
  fetch(onlineUrl('/leaderboard?n=20' + (meName ? '&me=' + encodeURIComponent(meName) : '')),
    { cache: 'no-cache' })
    .then(function (r) { return r.json(); })
    .then(function (res) {
      if (seq !== lbSeq) return;
      var rows = (res && res.ok && Array.isArray(res.top)) ? res.top : [];
      renderRuns(rows, meName, {
        me: res && res.me ? res.me : null,
        meRank: res && res.meRank ? res.meRank : null,
        total: res && res.total ? res.total : 0,
      });
    })
    .catch(function () {
      if (seq !== lbSeq) return;
      list.innerHTML = '<div class="lb-empty">' + t('online.unavailable') + '</div>';
      lbSetMe('', '', meName);
    });
}

// Lightweight reachability probe of the public online board (bypasses the local proxy, CORS-open GET /api/ping).
function pingOnlineBoard() {
  var url = String(LB_API || '').replace(/\/$/, '') + '/api/ping';
  var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, 2500) : null;
  return fetch(url, { cache: 'no-store', signal: ctrl ? ctrl.signal : undefined })
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (j) { return !!(j && j.ok); })
    .catch(function () { return false; })
    .finally(function () { if (timer) clearTimeout(timer); });
}

// Hide all board UI and show a single dismissible notice (loading / network failure).
function setLbNotice(show, message) {
  var ids = ['lb-tabs', 'lb-subtabs', 'lb-name-row', 'lb-online-row', 'lb-cheat-note', 'lb-me'];
  for (var i = 0; i < ids.length; i++) {
    var el = document.getElementById(ids[i]);
    if (el) el.hidden = show;
  }
  var list = document.getElementById('lb-list');
  if (!list) return;
  if (show) {
    list.innerHTML = '<div class="lb-empty"></div>';
    list.firstChild.textContent = message;
  } else {
    list.innerHTML = '';
  }
}

function openLeaderboard() {
  ensureLeaderboardUI();
  var bd = document.getElementById('lb-backdrop');
  var nameInput = document.getElementById('lb-name');
  nameInput.value = getLbName();
  bd.classList.add('show');
  setLbNotice(true, t('common.loading'));
  getLocalBoardReady().then(function (ok) {
    if (ok) {
      setLbNotice(false);
      updateCheatNote();
      syncLocalTab(true);
      loadLbTab();
      return;
    }
    // Local server is absent: if the online board is enabled, ping it directly before declaring failure
    if (!isOnlineBoardEnabled()) {
      setLbNotice(true, t('lb.networkError'));
      return;
    }
    pingOnlineBoard().then(function (reachable) {
      if (!reachable) {
        setLbNotice(true, t('lb.networkError'));
        return;
      }
      setLbNotice(false);
      updateCheatNote();
      syncLocalTab(false);
      loadLbTab();
    });
  });
}

function showLbToast(text) {
  var t = document.createElement('div');
  t.className = 'lb-toast';
  t.textContent = text;
  uiRoot().appendChild(t);
  setTimeout(function () { t.classList.add('show'); }, 20);
  setTimeout(function () {
    t.classList.remove('show');
    setTimeout(function () { t.remove(); }, 300);
  }, 2600);
}

function submitScore(jsonText) {
  var data;
  try { data = JSON.parse(jsonText); } catch (e) { record('error', ['score-submit bad json', jsonText]); return; }
  data.name = getLbName() || t('common.unknownJoker');
  data.cid = deviceCid();
  // "Unlock All" is a built-in cheat flag (it disables achievements for the profile): excluded from all four boards (local/online × runs/progress)
  cheatProfile = (data.all_unlocked === true) || (data.all_unlocked === undefined && cheatProfile);
  if (cheatProfile) {
    updateCheatNote();
    showLbToast(t('lb.cheatNote'));
    record('log', ['unlock-all profile, score submission skipped']);
    return Promise.resolve();
  }
  return getLocalBoardReady().then(function (hasLocal) {
    var tasks = [];
    var localWritten = false, onlineRank = 0, onlineErr = '';

    // Local PK board: always write to the shared local board service (self-hosted / self-deployed) when detected
    if (hasLocal) {
      tasks.push(fetch(LB_LOCAL_BASE + '/api/local/leaderboard', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data)
      }).then(function (r) {
        if (r.ok) { localWritten = true; return; }
        if (r.status === 429 || r.status >= 500) queueAdd('leaderboard', data, 'local');
        throw new Error('HTTP ' + r.status);
      }).catch(function (e) {
        // non-HTTP failures are network-level problems: queue for replay
        if (!/^HTTP /.test(String(e && e.message))) queueAdd('leaderboard', data, 'local');
        record('error', ['local score submit failed', e && e.message ? e.message : String(e)]);
      }));
    }

    // Online board: write to the online server only after the player opts in (simple request without Content-Type, no CORS preflight)
    if (isOnlineJoined() && isOnlineBoardEnabled()) {
      tasks.push(fetch(onlineUrl('/leaderboard'), {
        method: 'POST',
        body: JSON.stringify(data)
      }).then(function (r) {
        return r.json().catch(function () { return null; }).then(function (res) {
          if (r.status === 429 || r.status >= 500) queueAdd('leaderboard', data, 'online');
          return res;
        });
      }).then(function (res) {
        if (res && res.ok) {
          // Remember the nickname used for the latest upload so a rename can ask the server to migrate old scores
          try { localStorage.setItem('balatro_lb_lastsub', data.name); } catch (_) { }
          onlineRank = res.rank || 0;
        } else {
          onlineErr = (res && res.error) || t('common.unknownError');
        }
      }).catch(function (err) {
        queueAdd('leaderboard', data, 'online');
        onlineErr = err && err.message ? err.message : String(err);
      }));
    }

    return Promise.all(tasks).then(function () {
      queueFlush();
      if (isOnlineJoined() && isOnlineBoardEnabled()) {
        if (onlineErr) showLbToast(t('score.onlineFail') + onlineErr);
        else showLbToast((localWritten ? t('score.localPlusOnline') : t('score.onlineOnly')) +
          t('score.uploaded', { ante: data.ante,
            rank: onlineRank ? t('score.rankSuffix', { n: onlineRank }) : '',
            win: data.win ? ' 🏆' : '' }));
      } else if (hasLocal) {
        showLbToast(localWritten ? t('score.localUploaded', { ante: data.ante, win: data.win ? ' 🏆' : '' }) : t('score.localUnavailable'));
      } else {
        showLbToast(t('score.localOnly'));
      }
    });
  });
}

// Career & jokers: the game pushes a profile snapshot every time the popup opens
function syncStats(jsonText) {
  var data;
  try { data = JSON.parse(jsonText); } catch (e) { record('error', ['lb-sync bad json', jsonText]); return; }
  data.name = getLbName() || t('common.unknownJoker');
  data.cid = deviceCid(); // profiles belong to the cloud ID so renaming does not split them
  data.synced_at = new Date().toISOString().slice(0, 19) + 'Z';
  // Opening the leaderboard makes the game push a profile snapshot first: use it to refresh the cheat flag and block progress uploads
  cheatProfile = (data.all_unlocked === true) || (data.all_unlocked === undefined && cheatProfile);
  updateCheatNote();
  if (cheatProfile) {
    record('log', ['unlock-all profile, progress sync skipped']);
    return Promise.resolve();
  }
  return getLocalBoardReady().then(function (hasLocal) {
    var tasks = [];
    // Shared local board service detected: always write local /api/local/progress
    if (hasLocal) {
      tasks.push(fetch(LB_LOCAL_BASE + '/api/local/progress', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data)
      }).then(function (r) {
        if (r.ok) return;
        if (r.status === 429 || r.status >= 500) queueAdd('progress', data, 'local');
        throw new Error('HTTP ' + r.status);
      }).catch(function (e) {
        if (!/^HTTP /.test(String(e && e.message))) queueAdd('progress', data, 'local');
        record('error', ['local stats sync failed', e && e.message ? e.message : String(e)]);
      }));
    }
    // Online board: write to the online server only after the player opts in
    if (isOnlineJoined() && isOnlineBoardEnabled()) {
      tasks.push(fetch(onlineUrl('/progress'), {
        method: 'POST',
        body: JSON.stringify(data)
      }).then(function (r) {
        return r.json().catch(function () { return null; }).then(function (res) {
          if (r.status === 429 || r.status >= 500) queueAdd('progress', data, 'online');
          return res;
        });
      }).then(function (res) {
        if (res && res.ok) record('log', ['stats synced for', data.name]);
        else record('error', ['stats sync failed', 'worker returned ok=false']);
      }).catch(function (err) {
        queueAdd('progress', data, 'online');
        record('error', ['stats sync failed', err && err.message ? err.message : String(err)]);
      }));
    }
    return Promise.all(tasks).then(function () {
      queueFlush();
    });
  });
}

// Progress board: the same four sub-progress items as the options progress panel, ranked by total progress
var PROGRESS_KEYS = [
  ['discovered'], ['challenges'], ['joker_stickers'], ['deck_stakes']
];

// Progress board has two sources: online = online server /api/progress, local = local server /api/local/progress
function loadCareerBoard(source) {
  var list = document.getElementById('lb-list');
  if (!list) return;
  var isLocal = source === 'local';
  var label = isLocal ? t('career.labelLocal') : t('career.labelOnline');
  list.innerHTML = '<div class="lb-loading">' + t('common.loading') + '</div>';
  var meName = getLbName().trim();
  var seq = ++lbSeq;
  fetch((isLocal ? LB_LOCAL_BASE + '/api/local/progress' : onlineUrl('/progress')),
    { cache: 'no-cache' })
    .then(function (r) { return r.json(); })
    .then(function (res) {
      if (Array.isArray(res)) return res;
      return (res && Array.isArray(res.players)) ? res.players : [];
    })
    .then(function (players) {
      if (seq !== lbSeq) return; // tab-switch race guard
      if (!Array.isArray(players) || players.length === 0) {
        list.innerHTML = '<div class="lb-empty">' + t('career.empty', { label: label }) + '</div>';
        lbSetMe('', '', meName);
        return;
      }
      // Total completion % = sum over the 4 items (Σunlocked / Σtotal), used for ranking; the four items are shown in the same row
      var rows = [];
      for (var i = 0; i < players.length; i++) {
        var p = players[i];
        var hSum = 0, oSum = 0, parts = [];
        for (var k = 0; k < PROGRESS_KEYS.length; k++) {
          var pg = (p.progress && p.progress[PROGRESS_KEYS[k][0]]) || {};
          hSum += pg.h || 0;
          oSum += pg.o || 0;
          parts.push(pg.o > 0 ? Math.round(100 * (pg.h || 0) / pg.o) : 0);
        }
        rows.push({
          name: p.name || t('common.unknownJoker'),
          pct: oSum > 0 ? (100 * hSum / oSum) : 0,
          parts: parts,
        });
      }
      rows.sort(function (a, b) { return b.pct - a.pct; });

      // Compact table rows (same as ante runs): ten rows + placeholder rows
      var html = '<table class="lb-table lb-career"><thead><tr>' +
        '<th>#</th><th>' + t('runs.thPlayer') + '</th><th>' + t('career.thTotal') + '</th><th>' + t('career.thCollection') + '</th><th>' + t('career.thChallenges') + '</th><th>' + t('career.thStickers') + '</th><th>' + t('career.thStakes') + '</th>' +
        '</tr></thead><tbody>';
      var shown = Math.min(rows.length, 10);
      for (var ii = 0; ii < shown; ii++) {
        var r = rows[ii];
        html += '<tr' + (meName && r.name === meName ? ' class="lb-win"' : '') + '>' +
          '<td class="lb-rank-' + Math.min(ii + 1, 3) + '">' + (ii + 1) + '</td>' +
          '<td class="lb-nametd">' + esc(r.name) + '</td>' +
          '<td class="lb-score">' + r.pct.toFixed(1) + '%</td>' +
          '<td class="lb-sub">' + r.parts[0] + '%</td>' +
          '<td class="lb-sub">' + r.parts[1] + '%</td>' +
          '<td class="lb-sub">' + r.parts[2] + '%</td>' +
          '<td class="lb-sub">' + r.parts[3] + '%</td>' +
        '</tr>';
      }
      for (var g = shown; g < 10; g++) {
        html += '<tr class="lb-ghost">' +
          '<td class="lb-rank-1">' + (g + 1) + '</td>' +
          '<td></td><td></td><td></td><td></td><td></td><td></td>' +
        '</tr>';
      }
      html += '</tbody></table>';
      list.innerHTML = html;
      // Bottom "Me" bar: the progress board returns all players, so the rank is exact
      if (!meName) { lbSetMe('', '', meName); return; }
      var meIdx = -1;
      for (var j = 0; j < rows.length; j++) {
        if (rows[j].name === meName) { meIdx = j; break; }
      }
      if (meIdx >= 0) {
        lbSetMe(rows[meIdx].pct.toFixed(1) + '%', '#' + (meIdx + 1), meName);
      } else {
        lbSetMe('', '', meName);
      }
    }).catch(function (err) {
      if (seq !== lbSeq) return;
      list.innerHTML = '<div class="lb-empty">' + t('career.fail', { label: label }) + esc(err && err.message ? err.message : err) + '</div>';
      lbSetMe('', '', meName);
    });
}

export { openLeaderboard, submitScore, syncStats };
