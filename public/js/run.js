/*
 * run.js — Balatro web loader.
 *
 * Based on runVersion.js from W0W53R/web-balatro (MIT License, Copyright (c) 2025 W0W53R)
 * and player.js from 2dengine/love.js (MIT License, Copyright (c) 2022 2dengine LLC).
 * Simplified to a single version with a local game.love: no online download or version picker.
 */
(function () {
  // All page-side DOM popup text comes from ui_lang.js (not part of the game.love UI)
  function t(key, vars) { return window.BalatroUI ? BalatroUI.t(key, vars) : key; }
  var canvas = document.getElementById('canvas');
  var spinner = document.getElementById('spinner');

  function fail(msg) {
    console.error(msg);
    loadInfoHide();
    canvas.style.display = 'none';
    spinner.className = 'error';
    spinner.textContent = msg;
  }

  // Capture console errors (the love.js runtime and SDL log through console.error)
  var consoleLog = [];
  window.__consoleLog = consoleLog; // Debug: readable by acceptance scripts
  window.__getLbNameForTest = getLbName; // Acceptance hook
  window.__balSubmit = submitScore; // Acceptance hook
  function record(kind, args) {
    try {
      var line = '[' + kind + '] ';
      for (var i = 0; i < args.length; i++) {
        var a = args[i];
        line += (typeof a === 'string') ? a : (function () { try { return JSON.stringify(a); } catch (e) { return String(a); } })();
        if (i < args.length - 1) line += ' ';
      }
      consoleLog.push(line);
      if (consoleLog.length > 2000) consoleLog.shift();
    } catch (e) { }
  }
  var _origError = console.error, _origWarn = console.warn, _origLog = console.log;
  console.error = function () { record('error', arguments); return _origError.apply(console, arguments); };
  console.warn = function () { record('warn', arguments); return _origWarn.apply(console, arguments); };
  console.log = function () { record('log', arguments); return _origLog.apply(console, arguments); };

  function dumpLog() {
    return consoleLog.slice(-14).join('\n') || '(无日志)';
  }

  // love.js's Exception.cpp patch pops an alert for EVERY C++ love::Exception, including
  // ones Lua handles normally while the game keeps running (e.g. "Could not open file xxx (not found)").
  // So only log them and never interrupt the game; real Lua errors are shown on screen by love.errhand.
  // Treat them as fatal only when the game has not finished booting yet.
  window.alert = function (msg) {
    record('alert', [msg]);
    console.error('[alert]', msg);
    if (!(window.Module && window.Module.calledRun)) {
      fail(t('common.errGame') + msg + '\n\n' + t('common.errTail') + '\n' + dumpLog());
    }
  };

  window.onerror = function (msg) {
    fail(t('common.errScript') + msg + '\n\n' + t('common.errTail') + '\n' + dumpLog());
    return true;
  };

  // Shared mount layer for our DOM popups: in phone portrait mode the whole layer rotates with the canvas
  // (same idea as Gold Miner's #container — a CSS transform makes inner position:fixed elements anchor to
  // this layer, so popups rotate with it). On desktop/landscape the layer has no transform and behaves
  // exactly like mounting on body. The layer is pointer-events:none (so it never blocks canvas clicks);
  // visible popups re-enable interaction, and the #dbg overlay still mounts on body to stay screen-upright.
  function uiRoot() {
    var root = document.getElementById('rot-root');
    if (!root) {
      root = document.createElement('div');
      root.id = 'rot-root';
      if (canvas.classList.contains('rot90')) root.classList.add('rot90');
      document.body.appendChild(root);
    }
    return root;
  }

  // Prefix the runtime's IndexedDB databases to avoid collisions with other apps.
  // Language-neutral prefix: the game supports multiple UI languages; the old _zh_ suffix was a localization-era leftover and no longer means anything.
  var GAME_VER = 'c862668ede';
  var PREFIX = 'Balatro_1.0.1o_';
  var originalOpen = indexedDB.open.bind(indexedDB);
  var originalDeleteDatabase = indexedDB.deleteDatabase.bind(indexedDB);
  indexedDB.open = function (name, version) {
    var prefixed = PREFIX + name;
    return version !== undefined
      ? originalOpen(prefixed, version)
      : originalOpen(prefixed);
  };
  indexedDB.deleteDatabase = function (name) {
    return originalDeleteDatabase(PREFIX + name);
  };

  // IndexedDB timestamp compatibility: in some environments (Chrome with extensions/policies, observed)
  // structured cloning of Date is broken — a new Date() stored in IndexedDB reads back as {}. Emscripten
  // IDBFS stores every record with a Date timestamp and indexes that field; once Date breaks, the index
  // is empty and populate() reads back no saves on boot (saves work in-game but reset on refresh;
  // imported ATB saves are lost too). Here, on put, IDBFS records (objects with a Date timestamp) have
  // their timestamp downgraded to milliseconds; IDBFS compares timestamps and sets utime in milliseconds,
  (function () {
    if (typeof IDBObjectStore === 'undefined' || !IDBObjectStore.prototype) return;
    var origPut = IDBObjectStore.prototype.put;
    if (!origPut || origPut.__balDateFix) return;
    function fixValue(v) {
      if (!v || typeof v !== 'object' || !(v.timestamp instanceof Date)) return v;
      var o = {};
      for (var k in v) {
        if (Object.prototype.hasOwnProperty.call(v, k)) o[k] = v[k];
      }
      o.timestamp = v.timestamp.getTime();
      return o;
    }
    var patched = function (value) {
      var args = Array.prototype.slice.call(arguments);
      args[0] = fixValue(args[0]);
      return origPut.apply(this, args);
    };
    patched.__balDateFix = true;
    IDBObjectStore.prototype.put = patched;
  })();

  /**
   * love.js keeps the clipboard inside wasm; the game sends requests via openURL (window.open),
   * and the page reads/writes the browser clipboard and mirrors it to an FS file.
   * (from setupClipboardBridge in W0W53R/web-balatro's runVersion.js)
   */
  function setupClipboardBridge() {
    var CLIPBOARD_FILE = 'web_clipboard.html'; // relative to the emscripten FS root
    var BRIDGE_PREFIX = 'web-balatro:';

    var lastText = '';
    var lastPasteEvent = 0;

    function writeClipboardFile(text) {
      if (typeof text !== 'string') text = lastText;
      lastText = text;
      if (!Module.FS_createDataFile) return;
      try { Module.FS_unlink('/' + CLIPBOARD_FILE); } catch (e) { }
      try {
        Module.FS_createDataFile('/', CLIPBOARD_FILE, new TextEncoder().encode(text), true, true, true);
      } catch (e) {
        console.error('Could not write clipboard file', e);
      }
    }

    function fallbackCopy(text) {
      var active = document.activeElement;
      var area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      try { document.execCommand('copy'); } catch (e) { }
      area.remove();
      if (active && active.focus) active.focus();
    }

    function writeBrowserClipboard(text) {
      writeClipboardFile(text);
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).catch(function () { fallbackCopy(text); });
      } else {
        fallbackCopy(text);
      }
    }

    function readBrowserClipboard() {
      // Ctrl+V content has already arrived through the paste event
      if (Date.now() - lastPasteEvent < 1000 || !(navigator.clipboard && navigator.clipboard.readText)) {
        writeClipboardFile(lastText);
        return;
      }
      navigator.clipboard.readText().then(
        function (text) { writeClipboardFile(text); },
        function () { writeClipboardFile(lastText); }
      );
    }

    // SDL cancels the Ctrl+V keydown, so the browser never fires the paste event.
    // Let the browser handle paste (the game still receives the key).
    window.addEventListener('keydown', function (event) {
      if ((event.ctrlKey || event.metaKey) && (event.code === 'KeyV' || event.key === 'v' || event.key === 'V')) {
        event.preventDefault = function () { };
      }
    }, true);

    document.addEventListener('paste', function (event) {
      var text = event.clipboardData && event.clipboardData.getData('text/plain');
      if (typeof text === 'string') {
        lastPasteEvent = Date.now();
        writeClipboardFile(text);
      }
      event.preventDefault();
    });

    // Tell the game the bridge is ready (see web_patches.lua); the FS only exists after love.js boots.
    var markerTimer = setInterval(function () {
      if (!(window.Module && Module.FS_createDataFile && Module.calledRun)) return;
      clearInterval(markerTimer);
      try {
        Module.FS_createDataFile('/', 'web_bridge_ready', new Uint8Array([49]), true, true, true);
      } catch (e) { }
    }, 50);

    window.open = function (url) {
      if (typeof url === 'string' && url.startsWith(BRIDGE_PREFIX)) {
        var body = url.slice(BRIDGE_PREFIX.length);
        var split = body.indexOf(':');
        var command = split === -1 ? body : body.slice(0, split);
        var arg = '';
        try { arg = split === -1 ? '' : decodeURIComponent(body.slice(split + 1)); } catch (e) { }

        if (command === 'debug-mouse') {
          try { (window.__debugMouse = window.__debugMouse || []).push(arg); } catch (e) { }
          return null;
        }
        if (command === 'clipboard-write') writeBrowserClipboard(arg);
        else if (command === 'clipboard-read') readBrowserClipboard();
        else if (command === 'fs-dirty') {
          if (!atbLock) {
            if (window.BalatroSave) window.BalatroSave.notify();
            if (window.BalatroServerSync) window.BalatroServerSync.notifyDirty();
          }
        }
        else if (command === 'lang') { if (window.BalatroUI) BalatroUI.setLang(arg); }
        else if (command === 'leaderboard') { openLeaderboard(); return null; }
        else if (command === 'about') { openAbout(); return null; }
        else if (command === 'lb-sync') { syncStats(arg); return null; }
        else if (command === 'score-submit') { submitScore(arg); return null; }
        return null;
      }
      // External links: navigate by synthesizing an <a target="_blank"> click instead of window.open —
      // some embedded browsers (e.g. ZCode's embedded page) open a tab on your behalf yet still return null,
      // so falling back to an anchor after window.open "fails" opens two tabs from one click.
      // Transient user activation from the real click is still valid, so popup blockers allow the anchor.
      try {
        var a = document.createElement('a');
        a.href = url;
        a.target = '_blank';
        a.rel = 'noopener';
        a.style.display = 'none';
        document.body.appendChild(a);
        a.click();
        a.remove();
      } catch (e) { }
      return null;
    };
  }

  // ---------- Leaderboard ----------
  // Online board data source: the online leaderboard server (LB_API, default https://balatro.025060.xyz):
  //   GET/POST /api/leaderboard → {ok,top:[...]} / submit a score {ok,rank,...}
  //   GET/POST /api/progress    → {ok,players:[...]} / sync progress {ok}
  //   GET /api/name · POST /api/rename · POST /api/leave · POST /api/feedback
  // The local PK board is served separately by the shared local server (self-hosted / self-deployed) under /api/local/*;
  // the two boards never fall back to each other; the local tab appears only if /api/local/status responds.
  // The player name lives in browser localStorage and is uploaded along with scores.

  var LB_API = (function () {
    try { return localStorage.getItem('balatro_lb_api') || 'https://balatro.025060.xyz'; }
    catch (e) { return 'https://balatro.025060.xyz'; }
  })();

  // Local PK requires a shared local board service behind the page (/api/local/status returning {ok:true,local:true}),
  // not just data sitting in each browser. The local API is deployed alongside the page, so derive the base path:
  //   /app/Balatro/ → /app/Balatro/api/local/* (fnOS app)
  //   /balatro/     → /balatro/api/local/* (subpath deployment)
  //   /             → /api/local/* (LAN server at the root)
  var LB_LOCAL_BASE = (location.pathname || '').replace(/\/[^/]*$/, '').replace(/\/$/, '');
  // Probe whether the local board service is really available (do not guess from the URL); cache success, retry 10s after failure
  var localBoardPromise = null;
  var localBoardFailAt = 0;
  function getLocalBoardReady() {
    if (localBoardPromise) return localBoardPromise;
    if (Date.now() - localBoardFailAt < 10000) return Promise.resolve(false);
    localBoardPromise = fetch(LB_LOCAL_BASE + '/api/local/status', { cache: 'no-cache' })
      .then(function (r) {
        if (!r.ok) return false;
        return r.json().then(function (res) {
          // Dedicated status endpoint so other services' responses are not mistaken for ours
          return !!(res && res.ok === true && res.local === true);
        });
      })
      .catch(function () { return false; })
      .then(function (ok) {
        if (!ok) { localBoardPromise = null; localBoardFailAt = Date.now(); }
        return ok;
      });
    return localBoardPromise;
  }

  var LB_NAME_KEY = 'balatro_lb_name';
  var LB_ONLINE_KEY = 'balatro_lb_online'; // '1' = player opted in to the online board
  function isOnlineJoined() {
    try { return localStorage.getItem(LB_ONLINE_KEY) === '1'; } catch (e) { return false; }
  }
  function setOnlineJoined(v) {
    try { localStorage.setItem(LB_ONLINE_KEY, v ? '1' : '0'); } catch (e) { }
  }

  // Random name: English adjective + noun + three digits (mirrors the 3D-Breakout lbRandomName word lists,
  // 3D-Breakout/web/assets/records_v42.js:814-818), e.g. "LightningPenguin357"
  var LB_ADJ = ['Lightning', 'Phantom', 'Blaze', 'Frost', 'Thunder', 'Star', 'Gale', 'Shadow', 'Rainbow', 'Mech', 'Pixel', 'Neon'];
  var LB_NOUN = ['Penguin', 'Cheetah', 'Eagle', 'Shark', 'Rocket', 'Ninja', 'Knight', 'Ghost', 'Tiger', 'Panda', 'Phoenix', 'Wolf'];
  function lbRandomName() {
    return LB_ADJ[(Math.random() * LB_ADJ.length) | 0] +
      LB_NOUN[(Math.random() * LB_NOUN.length) | 0] +
      (100 + ((Math.random() * 900) | 0));
  }

  // Device cloud ID (dzk format convention, prefix bal = web Balatro; same scheme as huarong hr-lb.js deviceCid):
  // renaming keeps scores; the server migrates old entries by cid
  function deviceCid() {
    try {
      var cid = localStorage.getItem('balatro_cid');
      if (!cid) {
        var seg = function () { return Math.floor(Math.random() * 0x10000).toString(16).padStart(4, '0'); };
        cid = 'bal-' + seg() + '-' + seg() + '-' + seg();
        localStorage.setItem('balatro_cid', cid);
      }
      return cid;
    } catch (e) { return ''; }
  }

  function getLbName() {
    try {
      var n = localStorage.getItem(LB_NAME_KEY);
      if (!n) {
        // First visit: assign a random default name and remember it
        n = lbRandomName();
        localStorage.setItem(LB_NAME_KEY, n);
      }
      return n;
    } catch (e) { return ''; }
  }

  function setLbName(name) {
    try { localStorage.setItem(LB_NAME_KEY, name); } catch (e) { }
  }

  var lbSeq = 0; // tab-switch race guard (shared by the progress and ante-run boards)
  var cheatProfile = false; // current profile used "Unlock All": excluded from all four boards, no score/progress uploads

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

    backdrop.addEventListener('click', function (e) { if (e.target === backdrop) hideLeaderboard(); });
    document.getElementById('lb-back').addEventListener('click', hideLeaderboard);
    // Rename triggers from the button, Enter in the input, or blur change; the 7-day cooldown is only stamped when the server accepts
    // (an older version stamped on rename 404 too, locking players out for 7 days — fixed: no stamp on 404/offline)
    function applyRename(inputEl) {
      var oldName = getLbName();
      var newName = (inputEl.value || '').trim();
      if (!newName) { inputEl.value = oldName; return; } // empty → keep the old name
      if (newName === oldName) return;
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
          fetch(LB_API + '/api/rename', {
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
        fetch(LB_API + '/api/name?name=' + encodeURIComponent(newName), { cache: 'no-cache' })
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

  // Show the "Local PK" main tab only when the shared local service is detected (switch to it on first discovery)
  function syncLocalTab(ok) {
    var tabs = document.getElementById('lb-tabs');
    if (!tabs) return;
    var btn = tabs.querySelector('.lb-tab[data-tab="local"]');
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
      var online = tabs.querySelector('.lb-tab[data-tab="online"]');
      if (online) online.classList.add('active');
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
    row.hidden = currentLbTab() !== 'online';
    var joined = isOnlineJoined();
    st.textContent = joined ? t('lb.joined') : t('lb.notJoined');
    btn.textContent = joined ? t('lb.leaveOnline') : t('lb.joinOnline');
  }

  // Online join/leave confirmation panel (reuses leaderboard styling; leaving lets the player keep or delete scores)
  function showOnlineDialog(title, desc, buttons) {
    var bd = document.getElementById('lb-optin-backdrop');
    if (!bd) {
      bd = document.createElement('div');
      bd.id = 'lb-optin-backdrop';
      bd.addEventListener('click', function (e) { if (e.target === bd) bd.classList.remove('show'); });
      uiRoot().appendChild(bd);
    }
    bd.innerHTML = '<div class="lb-frame"><div class="lb-panel">' +
      '<div class="lb-ptitle">' + title + '</div>' +
      '<div class="lb-privacy-text">' + desc + '</div>' +
      '<div id="lb-optin-btns"></div>' +
      '</div></div>';
    var box = bd.querySelector('#lb-optin-btns');
    buttons.forEach(function (b) {
      var el = document.createElement('button');
      el.textContent = b.label;
      el.addEventListener('click', function () {
        bd.classList.remove('show');
        if (b.onClick) b.onClick();
      });
      box.appendChild(el);
    });
    bd.classList.add('show');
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
          fetch(LB_API + '/api/leave', {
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

  // Rebuild visible DOM popups on language change (the in-game language menu notifies via the web-balatro:lang bridge)
  function applyUiLanguage() {
    var ids = ['lb-backdrop', 'about-backdrop', 'fb-backdrop', 'privacy-backdrop', 'save-backdrop', 'lb-optin-backdrop'];
    var open = {};
    ids.forEach(function (id) {
      var el = document.getElementById(id);
      if (el) {
        if (el.classList.contains('show')) open[id] = true;
        el.remove();
      }
    });
    if (open['lb-backdrop']) openLeaderboard();
    else if (open['about-backdrop']) openAbout();
    else if (open['fb-backdrop']) showFb();
    else if (open['privacy-backdrop']) showPrivacy();
    else if (open['save-backdrop']) openSave();
  }
  window.addEventListener('balatro-lang-change', applyUiLanguage);

  function hideLeaderboard() {
    var bd = document.getElementById('lb-backdrop');
    if (bd) bd.classList.remove('show');
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  // ---------- About popup (Discord icon slot) ----------
  function ensureAboutUI() {
    if (document.getElementById('about-backdrop')) return;
    var backdrop = document.createElement('div');
    backdrop.id = 'about-backdrop';
    backdrop.innerHTML =
      '<div class="lb-frame">' +
        '<div class="lb-panel">' +
          '<div class="lb-ptitle">' + t('about.title') + '</div>' +
          '<div class="lb-prow"><span class="lb-plabel">' + t('about.version') + '</span>' +
            '<span class="lb-pval">' + t('about.versionVal') + '</span></div>' +
          '<div class="lb-prow"><span class="lb-plabel">' + t('about.original') + '</span>' +
            '<span class="lb-pval">LocalThunk · playbalatro.com</span></div>' +
          '<div class="lb-prow"><span class="lb-plabel">' + t('about.port') + '</span>' +
            '<span class="lb-pval">rivenhere</span></div>' +
          '<button id="about-fb">' + t('about.fb') + '</button>' +
          '<button id="about-save">' + t('about.save') + '</button>' +
          '<button id="about-back">' + t('common.back') + '</button>' +
        '</div>' +
      '</div>';
    uiRoot().appendChild(backdrop);
    backdrop.addEventListener('click', function (e) { if (e.target === backdrop) hideAbout(); });
    document.getElementById('about-back').addEventListener('click', hideAbout);
    document.getElementById('about-fb').addEventListener('click', showFb);
    document.getElementById('about-save').addEventListener('click', function () {
      hideAbout();
      openSave();
    });
  }

  // ---------- Feedback popup (goes straight to the site owner; email required, channel marked src:'balatro') ----------
  function ensureFbUI() {
    if (document.getElementById('fb-backdrop')) return;
    var backdrop = document.createElement('div');
    backdrop.id = 'fb-backdrop';
    backdrop.innerHTML =
      '<div class="lb-frame">' +
        '<div class="lb-panel">' +
          '<div class="lb-ptitle">' + t('fb.title') + '</div>' +
          '<div class="lb-cid" id="fb-cid-line" hidden>' + t('common.cloudId') + ' <span></span></div>' +
          '<p class="fb-lead">' + t('fb.lead') + '</p>' +
          '<textarea id="fb-msg" maxlength="1000" rows="5" placeholder="' + t('fb.msgPh') + '"></textarea>' +
          '<input type="email" id="fb-contact" maxlength="200" placeholder="' + t('fb.contactPh') + '">' +
          '<div class="fb-actions">' +
            '<button id="fb-send">' + t('fb.send') + '</button>' +
            '<button id="fb-back">' + t('common.back') + '</button>' +
          '</div>' +
          '<span id="fb-state"></span>' +
          '<p class="fb-privacy">' + t('fb.privacy') + '</p>' +
        '</div>' +
      '</div>';
    uiRoot().appendChild(backdrop);
    backdrop.addEventListener('click', function (e) { if (e.target === backdrop) hideFb(); });
    document.getElementById('fb-back').addEventListener('click', hideFb);
    var cidLine = document.getElementById('fb-cid-line');
    var myCid = deviceCid();
    if (myCid) {
      cidLine.querySelector('span').textContent = myCid;
      cidLine.hidden = false;
    }

    var fbMsg = document.getElementById('fb-msg');
    var fbContact = document.getElementById('fb-contact');
    var fbSend = document.getElementById('fb-send');
    var fbState = document.getElementById('fb-state');
    function setFbState(text, kind) {
      fbState.textContent = text;
      fbState.className = 'fb-state' + (kind ? ' ' + kind : '');
    }
    fbSend.addEventListener('click', function () {
      var msg = (fbMsg.value || '').trim();
      if (!msg) { setFbState(t('fb.errNoMsg'), 'err'); fbMsg.focus(); return; }
      var contact = (fbContact.value || '').trim();
      if (!contact) { setFbState(t('fb.errNoContact'), 'err'); fbContact.focus(); return; }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact)) {
        setFbState(t('fb.errEmail'), 'err'); fbContact.focus(); return;
      }
      fbSend.disabled = true;
      setFbState(t('fb.sending'), '');
      try {
        fetch(LB_API + '/api/feedback', {
          method: 'POST',
          body: JSON.stringify({ message: msg, contact: contact, src: 'balatro' })
        }).then(function (r) { return r.json(); }).then(function (j) {
          if (j && j.ok) {
            fbMsg.value = '';
            setFbState(t('fb.ok'), 'ok');
          } else {
            setFbState(t('fb.failPrefix') + ((j && j.error) || t('fb.failUnavailable')), 'err');
          }
        }).catch(function () {
          setFbState(t('fb.failNetwork'), 'err');
        }).then(function () { fbSend.disabled = false; });
      } catch (_) {
        fbSend.disabled = false;
        setFbState(t('fb.failUnsupported'), 'err');
      }
    });
  }

  // ---------- Privacy popup (copy structure mirrors 3D-Breakout's privacy terms; cloud ID styling aligned) ----------
  function ensurePrivacyUI() {
    if (document.getElementById('privacy-backdrop')) return;
    var backdrop = document.createElement('div');
    backdrop.id = 'privacy-backdrop';
    var myCid = deviceCid();
    var cidLine = myCid
      ? '<div class="lb-cid">' + t('common.cloudId') + ' <span>' + myCid + '</span></div>'
      : '';
    backdrop.innerHTML =
      '<div class="lb-frame">' +
        '<div class="lb-panel">' +
          '<div class="lb-ptitle">' + t('privacy.title') + '</div>' +
          cidLine +
          '<div class="lb-privacy-text">' +
            t('privacy.l1') + '<br>' +
            t('privacy.l2') + '<br>' +
            t('privacy.l3') + '<br>' +
            t('privacy.l4') + '<br>' +
            t('privacy.l5') + '<br>' +
            t('privacy.l6') + '<br>' +
            t('privacy.l7') + '<br>' +
            t('privacy.l8') + '<br>' +
            t('privacy.l9') + '<br>' +
            t('privacy.l10') +
          '</div>' +
          '<button id="privacy-back">' + t('common.back') + '</button>' +
        '</div>' +
      '</div>';
    uiRoot().appendChild(backdrop);
    backdrop.addEventListener('click', function (e) { if (e.target === backdrop) hidePrivacy(); });
    document.getElementById('privacy-back').addEventListener('click', hidePrivacy);
  }

  function showPrivacy() {
    ensurePrivacyUI();
    document.getElementById('privacy-backdrop').classList.add('show');
  }

  function hidePrivacy() {
    var bd = document.getElementById('privacy-backdrop');
    if (bd) bd.classList.remove('show');
  }

  // ---------- Save management: export / import backups ----------
  // Game saves live in the Emscripten in-memory FS at /home/web_user/love/game and are flushed by save_sync.js
  // to browser IndexedDB. Whether opened in an app or directly by URL, saves live in the browser, not on server disk;
  // switching browsers or clearing data loses them — so provide file-level export/import for players to back up and migrate.
  var SAVE_DIR = '/home/web_user/love/game';
  var SAVE_MAGIC = 'balatro-web-save';

  function bytesToBase64(bytes) {
    var s = '', chunk = 0x8000;
    for (var i = 0; i < bytes.length; i += chunk) {
      s += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(s);
  }
  function base64ToBytes(b64) {
    var s = atob(b64), bytes = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i);
    return bytes;
  }
  function readSaveFiles() {
    var FS = window.Module && Module.FS;
    if (!FS || !FS.analyzePath(SAVE_DIR).exists) return {};
    var out = {};
    (function walk(dir) {
      FS.readdir(dir).forEach(function (name) {
        if (name === '.' || name === '..') return;
        var full = dir.replace(/\/$/, '') + '/' + name;
        if (FS.isDir(FS.stat(full).mode)) walk(full);
        else out[full] = FS.readFile(full);
      });
    })(SAVE_DIR);
    return out;
  }
  function buildSaveBackup() {
    var files = readSaveFiles();
    var payload = {
      magic: SAVE_MAGIC, version: 1,
      exportedAt: new Date().toISOString(), name: getLbName(), files: {}
    };
    Object.keys(files).forEach(function (p) { payload.files[p] = bytesToBase64(files[p]); });
    return payload;
  }
  function setSaveState(text, kind) {
    var el = document.getElementById('save-state');
    if (!el) return;
    el.textContent = text;
    el.className = 'save-state' + (kind ? ' ' + kind : '');
  }
  function exportSave() {
    try {
      if (window.BalatroSave) window.BalatroSave.flush();
      var payload = buildSaveBackup();
      var paths = Object.keys(payload.files);
      if (!paths.length) { setSaveState(t('save.noFiles'), 'err'); return; }
      var blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
      var url = URL.createObjectURL(blob);
      var d = new Date();
      var stamp = d.getFullYear() + ('0' + (d.getMonth() + 1)).slice(-2) + ('0' + d.getDate()).slice(-2) +
        '-' + ('0' + d.getHours()).slice(-2) + ('0' + d.getMinutes()).slice(-2);
      var a = document.createElement('a');
      a.href = url;
      a.download = 'balatro-save-' + stamp + '.json';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
      setSaveState(t('save.exportOk', { n: paths.length }), 'ok');
    } catch (e) {
      setSaveState(t('save.exportFail') + (e && e.message ? e.message : String(e)), 'err');
    }
  }
  function applySaveBackup(text) {
    var payload;
    try { payload = JSON.parse(text); } catch (e) { setSaveState(t('save.badJson'), 'err'); return false; }
    if (!payload || payload.magic !== SAVE_MAGIC || !payload.files || typeof payload.files !== 'object') {
      setSaveState(t('save.notBackup'), 'err'); return false;
    }
    var FS = window.Module && Module.FS;
    if (!FS) { setSaveState(t('save.fsNotReady'), 'err'); return false; }
    try {
      if (FS.analyzePath(SAVE_DIR).exists) {
        (function clear(dir) {
          FS.readdir(dir).forEach(function (name) {
            if (name === '.' || name === '..') return;
            var full = dir.replace(/\/$/, '') + '/' + name;
            if (FS.isDir(FS.stat(full).mode)) { clear(full); FS.rmdir(full); }
            else FS.unlink(full);
          });
        })(SAVE_DIR);
        FS.rmdir(SAVE_DIR);
      }
      FS.mkdirTree(SAVE_DIR);
      var count = 0;
      Object.keys(payload.files).forEach(function (p) {
        if (p.indexOf(SAVE_DIR + '/') !== 0) throw new Error(t('save.illegalPath') + p);
        if (typeof payload.files[p] !== 'string') throw new Error(t('save.corruptFile') + p);
        FS.mkdirTree(p.slice(0, p.lastIndexOf('/')));
        FS.writeFile(p, base64ToBytes(payload.files[p]));
        count++;
      });
      // With a local server, mark the import as pending upload so the reload sends it to the server instead of being overwritten by the old save
      if (window.BalatroServerSync) window.BalatroServerSync.markLocalReplacement();
      // Hand off to save_sync.js's debounced flush to avoid racing the pagehide write-back on reload
      if (window.BalatroSave) window.BalatroSave.notify();
      setSaveState(t('save.importOk', { n: count }), 'ok');
      setTimeout(function () { location.reload(); }, 800);
      return true;
    } catch (e) {
      setSaveState(t('save.importFail') + (e && e.message ? e.message : String(e)), 'err');
      return false;
    }
  }
  function confirmImportSave(text) {
    showOnlineDialog(t('save.importTitle'),
      t('save.importDesc'),
      [
        { label: t('save.importConfirm'), onClick: function () { applySaveBackup(text); } },
        { label: t('common.cancel'), onClick: null }
      ]);
  }
  function ensureSaveUI() {
    if (document.getElementById('save-backdrop')) return;
    var backdrop = document.createElement('div');
    backdrop.id = 'save-backdrop';
    backdrop.innerHTML =
      '<div class="lb-frame"><div class="lb-panel">' +
        '<div class="lb-ptitle">' + t('save.title') + '</div>' +
        '<div class="lb-privacy-text">' +
          ((window.BalatroServerSync && window.BalatroServerSync.isActive())
            ? t('save.serverDesc')
            : t('save.desc1') + t('save.desc2')) +
        '</div>' +
        '<div id="save-state" class="save-state"></div>' +
        '<div id="save-btns">' +
          '<button id="save-export">' + t('save.export') + '</button>' +
          '<button id="save-import">' + t('save.import') + '</button>' +
        '</div>' +
        '<input type="file" id="save-file" accept=".json,.balatrosave,application/json" hidden>' +
        '<button id="save-back">' + t('common.back') + '</button>' +
      '</div></div>';
    uiRoot().appendChild(backdrop);
    backdrop.addEventListener('click', function (e) { if (e.target === backdrop) hideSave(); });
    document.getElementById('save-back').addEventListener('click', hideSave);
    document.getElementById('save-export').addEventListener('click', exportSave);
    var fileEl = document.getElementById('save-file');
    document.getElementById('save-import').addEventListener('click', function () { fileEl.value = ''; fileEl.click(); });
    fileEl.addEventListener('change', function () {
      var f = fileEl.files && fileEl.files[0];
      if (!f) return;
      var reader = new FileReader();
      reader.onload = function () { confirmImportSave(String(reader.result)); };
      reader.onerror = function () { setSaveState(t('save.readFail'), 'err'); };
      reader.readAsText(f);
    });
  }
  function openSave() { ensureSaveUI(); document.getElementById('save-backdrop').classList.add('show'); }
  function hideSave() { var bd = document.getElementById('save-backdrop'); if (bd) bd.classList.remove('show'); }
  window.__balSaveBackup = buildSaveBackup; // Acceptance hook
  window.__balSaveImport = applySaveBackup; // Acceptance hook

  // ---------- Temporary: import saves exported by the ATB web version (console-only, no UI entry) ----------
  // ATB export format: { game_id:"atb_balatro", version:"1.0.0", timestamp, data:{ "1/meta.jkr":"return {...}", ... } }
  // Usage (DevTools console): __atbImportSave() opens a file picker for atb_balatro_save_*.json;
  // or pass an object/text directly: __atbImportSave(jsonTextOrObj). The page reloads after import.
  var atbLock = false; // between write and reload, stop the old page's game from overwriting the FS with its in-memory save
  function atbFail(msg) {
    console.error('[atb-import] ' + msg);
    setSaveState(t('save.importFail') + msg, 'err');
    return false;
  }
  function atbWriteFiles(data) {
    var FS = window.Module && Module.FS;
    if (!FS) return atbFail('FS 尚未就绪');
    var enc = new TextEncoder();
    var keys = Object.keys(data).filter(function (k) { return /\.jkr$/i.test(k); });
    if (!keys.length) return atbFail('data 里没有 .jkr 文件');
    // Validate everything first; abort on any invalid entry so no half-written save set is left behind
    var checked = {};
    keys.forEach(function (k) {
      if (k.indexOf('..') !== -1 || k.charAt(0) === '/' || /[\\:*?"<>|]/.test(k)) throw new Error('非法路径: ' + k);
      var v = data[k];
      if (typeof v !== 'string') throw new Error('文件内容不是字符串: ' + k);
      v = v.replace(/^\uFEFF/, '').replace(/^\s+/, '');
      // The game's get_compressed skips decompression only for files starting with 'return'; plaintext must be an uncompressed Lua table
      if (v.slice(0, 6) !== 'return') throw new Error('不是明文字符串表: ' + k);
      checked[k] = v;
    });

    var origWrite = FS.writeFile, origUnlink = FS.unlink;
    // Stop the old page's game loop first: Lua's save_manager writes through FS.open/FS.write/FS.close,
    // which FS.writeFile interception cannot block; with the loop stopped it cannot write the old in-memory save back (symptom: high-score table all zeros).
    var paused = false;
    try {
      if (window.Module && typeof Module.pauseMainLoop === 'function') { Module.pauseMainLoop(); paused = true; }
    } catch (e) { console.warn('[atb-import] pauseMainLoop 失败: ' + e.message); }
    atbLock = true;
    try {
      // Clear the current save directory (same as the UI backup import: replace the whole directory, no stale unlock_notify leftovers)
      if (FS.analyzePath(SAVE_DIR).exists) {
        (function clear(dir) {
          FS.readdir(dir).forEach(function (name) {
            if (name === '.' || name === '..') return;
            var full = dir.replace(/\/$/, '') + '/' + name;
            if (FS.isDir(FS.stat(full).mode)) { clear(full); FS.rmdir(full); }
            else FS.unlink(full);
          });
        })(SAVE_DIR);
        FS.rmdir(SAVE_DIR);
      }
      FS.mkdirTree(SAVE_DIR);
      keys.forEach(function (k) {
        var dest = SAVE_DIR + '/' + k;
        FS.mkdirTree(dest.slice(0, dest.lastIndexOf('/')));
        FS.writeFile(dest, enc.encode(checked[k]));
        console.log('[atb-import] wrote ' + dest + ' (' + checked[k].length + ' chars)');
      });
    } catch (e) {
      atbLock = false;
      if (paused) { try { Module.resumeMainLoop && Module.resumeMainLoop(); } catch (e2) {} }
      return atbFail('导入失败: ' + e.message);
    }

    // The old page is still alive: Lua's save_manager may write back the empty pre-import profile.jkr from memory,
    // leaving "unlocks/progress present, high scores all zero". Lock writes/deletes in the save directory and sync + reload immediately, leaving no race window.
    FS.writeFile = function (path) {
      if (String(path).indexOf(SAVE_DIR + '/') === 0) { console.warn('[atb-import] blocked write ' + path); return; }
      return origWrite.apply(this, arguments);
    };
    FS.unlink = function (path) {
      if (String(path).indexOf(SAVE_DIR + '/') === 0) { console.warn('[atb-import] blocked unlink ' + path); return; }
      return origUnlink.apply(this, arguments);
    };
    if (window.BalatroServerSync) window.BalatroServerSync.markLocalReplacement();
    setSaveState(t('save.importOk', { n: keys.length }), 'ok');
    var done = false;
    var finish = function () { if (!done) { done = true; location.reload(); } };
    try { FS.syncfs(false, finish); } catch (e) { console.error('[atb-import] syncfs 失败: ' + e.message); finish(); }
    setTimeout(finish, 2500); // fallback if the syncfs callback is lost
    return true;
  }
  function importAtbSave(input) {
    if (!input) {
      var el = document.getElementById('atb-import-file');
      if (!el) {
        el = document.createElement('input');
        el.type = 'file'; el.accept = '.json,application/json'; el.id = 'atb-import-file';
        el.style.display = 'none';
        document.body.appendChild(el);
        el.addEventListener('change', function () {
          var f = el.files && el.files[0];
          if (!f) return;
          var reader = new FileReader();
          reader.onload = function () { importAtbSave(String(reader.result)); };
          reader.readAsText(f);
        });
      }
      el.value = '';
      el.click();
      return;
    }
    var obj = input;
    if (typeof input === 'string') {
      try { obj = JSON.parse(input); } catch (e) { return atbFail('JSON 解析失败: ' + e.message); }
    }
    if (!obj || !obj.data || typeof obj.data !== 'object') return atbFail('不是 ATB 导出存档（缺少 data）');
    if (obj.game_id && obj.game_id !== 'atb_balatro') return atbFail('game_id 不是 atb_balatro');
    try { return atbWriteFiles(obj.data); } catch (e) { return atbFail('导入失败: ' + e.message); }
  }
  window.__atbImportSave = importAtbSave; // Temporary: ATB save import (console only)

  function showFb() {
    ensureFbUI();
    document.getElementById('fb-backdrop').classList.add('show');
  }

  function hideFb() {
    var bd = document.getElementById('fb-backdrop');
    if (bd) bd.classList.remove('show');
  }

  function hideAbout() {
    var bd = document.getElementById('about-backdrop');
    if (bd) bd.classList.remove('show');
  }

  function openAbout() {
    ensureAboutUI();
    document.getElementById('about-backdrop').classList.add('show');
  }

  // Score formatting: thousands separators below 1e7, scientific notation above (matches the game's big-number style)
  function fmtScore(n) {
    n = Number(n) || 0;
    if (!isFinite(n)) return '—';
    if (n < 1e7) return String(Math.floor(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    var e = Math.floor(Math.log10(n));
    return (n / Math.pow(10, e)).toFixed(2) + 'e' + e;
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
    fetch(LB_API + '/api/leaderboard?n=20' + (meName ? '&me=' + encodeURIComponent(meName) : ''),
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

  function openLeaderboard() {
    ensureLeaderboardUI();
    var bd = document.getElementById('lb-backdrop');
    var nameInput = document.getElementById('lb-name');
    nameInput.value = getLbName();
    bd.classList.add('show');
    updateCheatNote();
    getLocalBoardReady().then(function (ok) {
      syncLocalTab(ok);
      loadLbTab();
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
          if (!r.ok) throw new Error('HTTP ' + r.status);
          localWritten = true;
        }).catch(function (e) {
          record('error', ['local score submit failed', e && e.message ? e.message : String(e)]);
        }));
      }

      // Online board: write to the online server only after the player opts in (simple request without Content-Type, no CORS preflight)
      if (isOnlineJoined()) {
        tasks.push(fetch(LB_API + '/api/leaderboard', {
          method: 'POST',
          body: JSON.stringify(data)
        }).then(function (r) { return r.json(); }).then(function (res) {
          if (res && res.ok) {
            // Remember the nickname used for the latest upload so a rename can ask the server to migrate old scores
            try { localStorage.setItem('balatro_lb_lastsub', data.name); } catch (_) { }
            onlineRank = res.rank || 0;
          } else {
            onlineErr = (res && res.error) || t('common.unknownError');
          }
        }).catch(function (err) {
          onlineErr = err && err.message ? err.message : String(err);
        }));
      }

      return Promise.all(tasks).then(function () {
        if (isOnlineJoined()) {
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
        }).catch(function (e) {
          record('error', ['local stats sync failed', e && e.message ? e.message : String(e)]);
        }));
      }
      // Online board: write to the online server only after the player opts in
      if (isOnlineJoined()) {
        tasks.push(fetch(LB_API + '/api/progress', {
          method: 'POST',
          body: JSON.stringify(data)
        }).then(function (r) { return r.json(); }).then(function (res) {
          if (res && res.ok) record('log', ['stats synced for', data.name]);
          else record('error', ['stats sync failed', 'worker returned ok=false']);
        }).catch(function (err) {
          record('error', ['stats sync failed', err && err.message ? err.message : String(err)]);
        }));
      }
      return Promise.all(tasks);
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
    fetch((isLocal ? LB_LOCAL_BASE + '/api/local/progress' : LB_API + '/api/progress'),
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

  // Save flushing (in-memory FS → IndexedDB) lives in save_sync.js: love.js only flushes on beforeunload,
  // and the fnOS app window is an iframe where closing never fires beforeunload. The old Module.exit(0) call
  // here was a no-op (love.js does not export Module.exit) and has been removed.

  // WebGL context loss listener: only preventDefault lets the browser restore it later
  canvas.addEventListener('webglcontextlost', function (e) {
    record('gl', ['CONTEXT LOST']);
    e.preventDefault();
  }, false);
  canvas.addEventListener('webglcontextrestored', function () {
    record('gl', ['CONTEXT RESTORED']);
  }, false);

  // Refocus the canvas when the page gets focus (also needed when embedded in an iframe)
  window.onclick = function () { window.focus(); if (canvas) canvas.focus(); };

  // DOM input key protection: the game's SDL keydown preventDefaults Backspace and friends,
  // swallowing typing/deleting in inputs. Remove the block in the capture phase (same trick as the paste bridge; the game still gets the key).
  window.addEventListener('keydown', function (event) {
    var t = event.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) {
      event.preventDefault = function () { };
    }
  }, true);

  // Phone portrait rotation — same approach as Gold Miner's app/index.html:
  // 1) Touch detection uses ontouchstart/maxTouchPoints (same as Gold Miner; matchMedia
  //    pointer:coarse does not fire in the user's phone webview)
  // 2) Rotation and centering share one CSS rule: left/top 50% + translate(-50%,-50%) rotate(90deg)
  // 3) Coordinates: Ruffle reads offsetX (the browser's native inverse mapping of the CSS transform, which is
  //    why Gold Miner hits correctly with zero code); love.js's SDL reads clientX − getBoundingClientRect()
  //    and converts itself (observed in love.min.js: SDL1 Browser glue, __fillMouseEventData and
  //    touch handling all use clientX−rect.left and never use pointer events), so after rotation we
  //    must invert the mapping. Redefine clientX/clientY on the Touch / MouseEvent PROTOTYPES
  //    (Touch also has pageX/pageY): under rot90, map screen coordinates back through the exact
  //    geometric inverse of rotate(90deg) into the canvas client space. SDL (touch + mouse), synthesized
  //    mouse events and pointer events all pass through one exit, instead of rewriting instance
  //    properties per event — on some phone engines defineProperty on Touch instances fails or the object is frozen, which made real-device clicks miss.
  var IS_TOUCH = 'ontouchstart' in window || (navigator.maxTouchPoints || 0) > 0;

  function rotPairFromClient(ox, oy) {
    if (!canvas.classList.contains('rot90')) return null;
    var r = canvas.getBoundingClientRect();
    if (!r.width || !r.height) return null;
    var W = parseFloat(canvas.style.width), H = parseFloat(canvas.style.height);
    if (!W || !H) return null;
    // Exact geometric inverse of rotate(90deg) (around the box center, same centering as Gold Miner):
    // local x = clientY − AABB.top; local y = AABB.right − clientX.
    // Then invert SDL's conversion (gameX=(clientX−left)×(canvas.width/rect.width)) to get client',
    // so gameX = local coordinate × (canvas.width / box width), the same conversion as when unrotated.
    var lx = oy - r.top, ly = r.left + r.width - ox;
    return [r.left + lx * (r.width / W), r.top + ly * (r.height / H)];
  }
  function rotPairFromPage(ox, oy) {
    var sx = window.scrollX || 0, sy = window.scrollY || 0;
    var t = rotPairFromClient(ox - sx, oy - sy);
    return t ? [t[0] + sx, t[1] + sy] : null;
  }
  var rotRemapProto = (function () {
    var T = window.Touch, M = window.MouseEvent;
    if (!T || !M) return false;
    var origT = {}, origM = {}, ok = true;
    ['clientX', 'clientY', 'pageX', 'pageY'].forEach(function (p) {
      var d = Object.getOwnPropertyDescriptor(T.prototype, p);
      if (d && d.get && d.configurable) origT[p] = d; else ok = false;
    });
    ['clientX', 'clientY'].forEach(function (p) {
      var d = Object.getOwnPropertyDescriptor(M.prototype, p);
      if (d && d.get && d.configurable) origM[p] = d; else ok = false;
    });
    if (!ok) return false;
    function patch(proto, prop, orig, make) {
      // make returns null/undefined for "no transform" (not rotated or geometry unavailable).
      // Replace only with a finite number and fall back to the original otherwise — previously make's null
      // was returned as the result, so on desktop (never rot90) clientX read as null and clicks broke.
      Object.defineProperty(proto, prop, {
        get: function () {
          var v = make.call(this);
          return (typeof v === 'number' && isFinite(v)) ? v : orig.get.call(this);
        },
        set: undefined, configurable: true, enumerable: orig.enumerable,
      });
    }
    try {
      patch(T.prototype, 'clientX', origT.clientX, function () {
        var t = rotPairFromClient(origT.clientX.get.call(this), origT.clientY.get.call(this));
        return t && t[0];
      });
      patch(T.prototype, 'clientY', origT.clientY, function () {
        var t = rotPairFromClient(origT.clientX.get.call(this), origT.clientY.get.call(this));
        return t && t[1];
      });
      patch(T.prototype, 'pageX', origT.pageX, function () {
        var t = rotPairFromPage(origT.pageX.get.call(this), origT.pageY.get.call(this));
        return t && t[0];
      });
      patch(T.prototype, 'pageY', origT.pageY, function () {
        var t = rotPairFromPage(origT.pageX.get.call(this), origT.pageY.get.call(this));
        return t && t[1];
      });
      patch(M.prototype, 'clientX', origM.clientX, function () {
        var t = rotPairFromClient(origM.clientX.get.call(this), origM.clientY.get.call(this));
        return t && t[0];
      });
      patch(M.prototype, 'clientY', origM.clientY, function () {
        var t = rotPairFromClient(origM.clientX.get.call(this), origM.clientY.get.call(this));
        return t && t[1];
      });
      return true;
    } catch (e) {
      // On any failure: restore all original descriptors and use the per-event fallback
      try {
        Object.defineProperties(T.prototype, origT);
        Object.defineProperties(M.prototype, origM);
      } catch (e2) { }
      return false;
    }
  })();

  if (!rotRemapProto) {
    // Fallback: rewrite instance properties per event in the capture phase (mouse events prefer offsetX — the browser's native inverse mapping)
    function remapRotatedEvent(e) {
      if (!canvas.classList.contains('rot90')) return;
      var r = canvas.getBoundingClientRect();
      if (!r.width || !r.height) return;
      var W = parseFloat(canvas.style.width), H = parseFloat(canvas.style.height);
      if (!W || !H) return;
      var fix = function (obj, lx, ly) {
        if (!obj || obj.__rot) return;
        var nx = r.left + lx * (r.width / W);
        var ny = r.top + ly * (r.height / H);
        Object.defineProperty(obj, 'clientX', { value: nx });
        Object.defineProperty(obj, 'clientY', { value: ny });
        Object.defineProperty(obj, 'pageX', { value: nx });
        Object.defineProperty(obj, 'pageY', { value: ny });
        obj.__rot = true;
      };
      if (e.changedTouches) {
        for (var i = 0; i < e.changedTouches.length; i++) {
          var a = e.changedTouches[i];
          fix(a, a.clientY - r.top, r.left + r.width - a.clientX);
        }
        for (var j = 0; j < e.touches.length; j++) {
          var b = e.touches[j];
          fix(b, b.clientY - r.top, r.left + r.width - b.clientX);
        }
        for (var k = 0; k < (e.targetTouches || []).length; k++) {
          var c = e.targetTouches[k];
          fix(c, c.clientY - r.top, r.left + r.width - c.clientX);
        }
      } else {
        var lx = (typeof e.offsetX === 'number') ? e.offsetX : e.clientY - r.top;
        var ly = (typeof e.offsetY === 'number') ? e.offsetY : r.left + r.width - e.clientX;
        fix(e, lx, ly);
      }
    }
    ['touchstart', 'touchmove', 'touchend', 'touchcancel', 'mousedown', 'mousemove', 'mouseup', 'click']
      .forEach(function (t) {
        window.addEventListener(t, function (e) {
          if (e.target === canvas) remapRotatedEvent(e);
        }, true);
      });
  }

  // Fullscreen (Gold Miner mechanism): lock landscape after entering — a successful lock means the OS displays landscape natively
  // and the CSS rotation fallback steps aside; if the lock fails silently, CSS rotation still covers it. Auto-attempt on touchend
  // without setting a "done" flag on failure, retrying on every finger lift: requestFullscreen is often rejected
  // in embedded webviews like fnOS, and the old touchstart trigger + one-shot flag meant fullscreen never happened again
  // (users reported "no auto-fullscreen on tap at phone resolution"); triggering on finger lift also avoids changing the viewport mid-tap.
  var fsAutoDone = false;
  canvas.addEventListener('touchend', function () {
    if (fsAutoDone || document.fullscreenElement || document.webkitFullscreenElement) {
      fsAutoDone = true;
      return;
    }
    var el = document.documentElement;
    var fn = el.requestFullscreen || el.webkitRequestFullscreen;
    if (!fn) return; // engine does not support it: leave the button for an explicit retry
    var p;
    try { p = fn.call(el); } catch (e) { return; }
    if (p && p.then) {
      p.then(function () {
        fsAutoDone = true;
        try {
          if (screen.orientation && screen.orientation.lock) {
            screen.orientation.lock('landscape').catch(function () { });
          }
        } catch (e2) { }
      }).catch(function () { });
    } else {
      fsAutoDone = true; // legacy webkit API has no Promise; calling it counts as submitted
    }
  }, { passive: true });

  // Portrait tap diagnostics overlay (shown only with ?debug=1): read-only; screenshot it when debugging tap offsets on real devices.
  // Shows viewport/geometry state + the last pointer event's raw client/offset + the coordinates
  // the game actually received (debug-mouse bridge). If the game's coordinates disagree with the visual tap position, compare against this overlay.
  if (location.search.indexOf('debug=1') !== -1) {
    var dbg = document.createElement('div');
    dbg.id = 'dbg';
    dbg.classList.add('show');
    document.body.appendChild(dbg);
    var dbgState = { ev: '（无）', lastTouch: '（无）' };
    function dbgRender() {
      var r = canvas.getBoundingClientRect();
      var lines = [
        'BUILD 20261122c proto=' + (rotRemapProto ? 'Y' : 'N') + ' touch=' + (IS_TOUCH ? 'Y' : 'N'),
        'viewport ' + window.innerWidth + 'x' + window.innerHeight + ' dpr=' + (window.devicePixelRatio || 1),
        'rot90=' + canvas.classList.contains('rot90') + ' rect ' +
          Math.round(r.left) + ',' + Math.round(r.top) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height),
        'style ' + canvas.style.width + ' x ' + canvas.style.height,
        'fs=' + (typeof (document.documentElement.requestFullscreen || document.documentElement.webkitRequestFullscreen)) +
          ' active=' + !!(document.fullscreenElement || document.webkitFullscreenElement),
        'ua=' + (navigator.userAgent || '').slice(0, 60),
        'ev ' + dbgState.ev,
        'touch ' + dbgState.lastTouch,
        'game ' + (window.__debugMouse || []).slice(-3).join(' | ') || '（无）',
      ];
      dbg.textContent = lines.join('\n');
    }
    ['pointerdown', 'mousedown', 'touchstart', 'touchend'].forEach(function (t) {
      window.addEventListener(t, function (e) {
        var parts = [t, 'tgt=' + (e.target && e.target.id || e.target && e.target.tagName)];
        if (typeof e.clientX === 'number') parts.push('c=' + Math.round(e.clientX) + ',' + Math.round(e.clientY));
        if (typeof e.offsetX === 'number') parts.push('o=' + Math.round(e.offsetX) + ',' + Math.round(e.offsetY));
        if (e.changedTouches && e.changedTouches[0]) {
          parts.push('t0=' + Math.round(e.changedTouches[0].clientX) + ',' + Math.round(e.changedTouches[0].clientY));
        }
        dbgState.ev = parts.join(' ');
        dbgRender();
      }, true);
    });
    setInterval(dbgRender, 600);
    dbgRender();
  }

  // Arrow keys/Enter do not scroll the page
  var codes = [37, 38, 39, 40, 13];
  window.addEventListener('keydown', function (e) {
    var t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
    if (codes.indexOf(e.keyCode || e.which || 0) > -1) e.preventDefault();
  });

  // Loading progress (text + thin bar under the red spinner, same idea as Gold Miner's loading page): game.love is ~58MB,
  // streamed with live "Loaded x / y MB (p%) · n s"; the text changes during wasm compile/startup.
  // Hidden when the game window appears (onRuntimeInitialized) or on error (fail).
  var loadInfoEl = document.getElementById('load-info');
  function fmtMB(n) { return (n / 1048576).toFixed(1) + ' MB'; }
  function loadInfoShow(text, ratio) {
    if (!loadInfoEl) return;
    loadInfoEl.firstChild.textContent = text;
    var fill = loadInfoEl.querySelector('.fill');
    if (fill) fill.style.width = Math.round(Math.min(Math.max(ratio, 0), 1) * 100) + '%';
  }
  function loadInfoHide() { if (loadInfoEl) loadInfoEl.classList.add('hidden'); }

  function start() {
    spinner.className = 'loading';
    setupClipboardBridge();
    loadInfoShow(t('common.prepare'), 0);
    // Local server (self-hosted / self-deployed) save sync: probe and read server saves in parallel with the game package download,
    // ready before love.js starts; installFSHook then overwrites after IDBFS has read back local saves
    var serverSyncReady = (window.BalatroServerSync && window.BalatroServerSync.prepare)
      ? window.BalatroServerSync.prepare() : Promise.resolve(false);

    // Workers static assets cap a single file at 25MiB: the official site splits game.love into parts,
    // while local/fpk serves a single file. Try the single file first; on 404 read and concatenate the parts in order.
    var GAME_PARTS = ['game/game.love.part1', 'game/game.love.part2'];
    function readData(res) {
      // Streaming read: show progress while downloading (fall back to a whole-buffer read if Content-Length is missing or the engine lacks streams)
      var total = parseInt(res.headers.get('Content-Length') || '0', 10) || 0;
      if (!res.body || !res.body.getReader) {
        return res.arrayBuffer().then(function (buf) {
          loadInfoShow(t('common.loaded') + ' ' + fmtMB(buf.byteLength), 1);
          return new Uint8Array(buf);
        });
      }
      var reader = res.body.getReader();
      var t0 = Date.now(), got = 0, chunks = [];
      function pump() {
        return reader.read().then(function (r) {
          if (r.done) return;
          chunks.push(r.value);
          got += r.value.length;
          var pct = total ? Math.round(got / total * 100) : 0;
          loadInfoShow(t('common.loaded') + ' ' + (total ? fmtMB(got) + ' / ' + fmtMB(total) + '（' + pct + '%）' : fmtMB(got)) +
            ' · ' + Math.round((Date.now() - t0) / 1000) + 's', total ? got / total : 0);
          return pump();
        });
      }
      return pump().then(function () {
        var data = new Uint8Array(got);
        for (var i = 0, o = 0; i < chunks.length; i++) { data.set(chunks[i], o); o += chunks[i].length; }
        return data;
      });
    }
    function loadParts(i, acc) {
      if (i >= GAME_PARTS.length) {
        loadInfoShow(t('common.startEngine'), 1);
        var data = new Uint8Array(acc.total);
        var o = 0;
        for (var k = 0; k < acc.chunks.length; k++) { data.set(acc.chunks[k], o); o += acc.chunks[k].length; }
        return data;
      }
      return fetch(GAME_PARTS[i] + '?v=' + GAME_VER, { cache: 'force-cache' }).then(function (res) {
        if (!res.ok) throw new Error(GAME_PARTS[i] + ' HTTP ' + res.status);
        return readData(res);
      }).then(function (part) {
        acc.chunks.push(part);
        acc.total += part.byteLength;
        loadInfoShow(t('common.loaded') + ' ' + fmtMB(acc.total) + '（' + t('common.partShard') + ' ' + (i + 1) + '/' + GAME_PARTS.length + '）', (i + 1) / GAME_PARTS.length);
        return loadParts(i + 1, acc);
      });
    }
    fetch('game/game.love?v=' + GAME_VER, { cache: 'force-cache' }).then(function (res) {
      if (res.ok) return readData(res).then(function (data) {
        loadInfoShow(t('common.startEngine'), 1);
        return data;
      });
      loadInfoShow(t('common.loadParts'), 0);
      return loadParts(0, { chunks: [], total: 0 });
    }).then(function (data) {

      var Module = window.Module || {};
      window.Module = Module;
      Module.INITIAL_MEMORY = 268435456;
      Module.canvas = canvas;
      Module.printErr = console.error;
      Module.arguments = ['game.love']; // first argument is the package path
      Module.preRun = [
        function () {
          Module.addRunDependency('fp game.love');
          Module.FS_createDataFile('/', 'game.love', data, true, true, true);
          Module.removeRunDependency('fp game.love');
          // Local server save hydration: IDBFS has read back local saves and Lua has not started yet, so merge the server's slot saves into the in-memory FS
          if (window.BalatroServerSync) window.BalatroServerSync.onPreRun(Module);
        }
      ];
      Module.onRuntimeInitialized = function () {
        spinner.className = 'hidden';
        loadInfoHide();
        canvas.style.display = 'block';
        canvas.focus();
        fitCanvas();
        if (window.BalatroServerSync) window.BalatroServerSync.onRuntimeReady();
      };

      // Proportional canvas scaling and centering: the backing size is set by love.js from the game window (conf.lua 1280×720);
      // stretching to fill the window via CSS (e.g. 1280×800) makes the two axis scales differ, so mouse hit areas drift
      // tens of pixels from the picture — unnoticeable on big buttons, but enough to miss the 44px main-menu icons.
      // Uniform scaling keeps both axes equal, so hit areas = picture; it recomputes when canvas size changes on fullscreen toggle.
      // Phone portrait (same IS_TOUCH + portrait check as Gold Miner): rotate the 16:9 game by 90°,
      // centered with Gold Miner's left/top 50% + translate(-50%,-50%) rotate(90deg);
      // rotation is around the box center so the AABB stays screen-centered; back in landscape, clear inline styles to restore
      // the native inset:0 + margin:auto centering and avoid leftover left/top/margin offsets.
      function isPortraitPhone() {
        return IS_TOUCH && window.innerHeight > window.innerWidth;
      }
      function fitCanvas() {
        var bw = canvas.width, bh = canvas.height;
        if (!bw || !bh) return;
        var portrait = isPortraitPhone();
        canvas.classList.toggle('rot90', portrait);
        var ui = document.getElementById('rot-root'); // popup mount layer rotates with the canvas
        if (ui) ui.classList.toggle('rot90', portrait);
        var vw = portrait ? window.innerHeight : window.innerWidth; // available length along the game's horizontal axis after rotation
        var vh = portrait ? window.innerWidth : window.innerHeight; // available length along the game's vertical axis
        var s = Math.min(vw / bw, vh / bh);
        canvas.style.width = Math.round(bw * s) + 'px';
        canvas.style.height = Math.round(bh * s) + 'px';
        if (portrait) {
          canvas.style.margin = '0';
          canvas.style.left = '50%';
          canvas.style.top = '50%';
          canvas.style.transform = 'translate(-50%, -50%) rotate(90deg)';
        } else {
          canvas.style.margin = '';
          canvas.style.left = '';
          canvas.style.top = '';
          canvas.style.transform = '';
        }
      }
      window.addEventListener('resize', fitCanvas);
      window.addEventListener('orientationchange', fitCanvas);
      new MutationObserver(fitCanvas).observe(canvas, { attributes: true, attributeFilter: ['width', 'height'] });

      // The runtime script exports Love(Module). Fetch same-origin love.wasm into Module.wasmBinary first:
      // love.min.js is a SINGLE_FILE build (wasm embedded as a data: URI), and emscripten fetches that
      // data: URI on startup — blocked where CSP restricts connect-src (the official site balatro.025060.xyz)
      // ("both async and sync fetching of the wasm failed"). Providing wasmBinary makes
      // emscripten prefer it, which works in both environments and skips base64 decoding.
      fetch('engine/love.wasm', { cache: 'no-cache' }).then(function (r) {
        if (!r.ok) throw new Error('love.wasm HTTP ' + r.status);
        return r.arrayBuffer();
      }).then(function (wb) {
        Module.wasmBinary = new Uint8Array(wb);
        var s = document.createElement('script');
        s.type = 'text/javascript';
        s.src = 'engine/love.min.js';
        s.async = true;
        s.onerror = function () { fail(t('common.errEngine')); };
        s.onload = function () {
          serverSyncReady.then(function () {
            try {
              window.Love(Module);
            } catch (e) {
              fail(e && e.message ? e.message : String(e));
            }
          });
        };
        document.body.appendChild(s);
      }).catch(function (err) {
        fail(err && err.message ? err.message : String(err));
      });
    }).catch(function (err) {
      fail(err && err.message ? err.message : String(err));
    });
  }

  start();
})();
