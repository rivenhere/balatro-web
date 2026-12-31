/*
 * account.js — personal center popup (local accounts on the self-hosted server).
 * Opened by the game via web-balatro:profile: (the black icon at the main menu's bottom-right).
 * Views: guest (register / login) → one-time recovery code → account info (regenerate code,
 * logout, delete with grace period). All state lives on the server behind the session cookie;
 * this module only renders forms. Identity changes clear the sync journal and reload the page,
 * so save hydration switches cleanly between per-uid slots and the shared slots.
 */
import { t, esc, uiRoot, record } from './core.js';
import { LB_LOCAL_BASE, getLbName } from './player.js';

const API = LB_LOCAL_BASE + '/api/local';

var statusCache = null; // { at, data }

async function fetchStatus(force) {
  if (!force && statusCache && Date.now() - statusCache.at < 15000) return statusCache.data;
  try {
    var r = await fetch(API + '/status', { cache: 'no-cache' });
    if (!r.ok) return null;
    var res = await r.json();
    if (!res || res.ok !== true || res.local !== true) return null;
    statusCache = { at: Date.now(), data: res };
    return res;
  } catch (e) {
    return null;
  }
}

/** POST JSON; resolves with the parsed body or rejects Error with the server error code. */
function post(path, body) {
  return fetch(API + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body || {}),
  }).then(async function (r) {
    var res = null;
    try { res = await r.json(); } catch (e) { }
    if (!r.ok || !res || res.ok !== true) {
      var err = new Error(res && res.error ? res.error : 'HTTP ' + r.status);
      err.code = res && res.error ? res.error : String(r.status);
      throw err;
    }
    return res;
  });
}

function errText(code) {
  var map = {
    'nickname taken': 'pf.errTaken',
    'invalid invite': 'pf.errInvite',
    'invite required': 'pf.errInviteRequired',
    'invalid credentials': 'pf.errCredentials',
    'unauthorized': 'pf.errCredentials',
    'invalid recovery code': 'pf.errCode',
    'invalid email': 'pf.errEmail',
    'invalid name': 'pf.errName',
    'too many requests': 'pf.errRate',
  };
  return t(map[code] || 'pf.errGeneric');
}

function copyText(text, btn) {
  var done = function () {
    if (!btn) return;
    btn.textContent = t('pf.copied');
    setTimeout(function () { btn.textContent = t('pf.copy'); }, 1600);
  };
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(done, function () { fallbackCopy(text); done(); });
  } else {
    fallbackCopy(text);
    done();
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

/** Identity changed → discard the per-slot sync journal and reload, so save hydration re-runs
 *  against the new storage (per-uid slots after login/register, shared slots after logout). */
function switchIdentity() {
  try { if (window.BalatroServerSync) window.BalatroServerSync.resetIdentity(); } catch (e) { }
  location.reload();
}

// ---------- popup scaffold (mirrors the leaderboard/about backdrops) ----------

function ensureBackdrop() {
  var bd = document.getElementById('profile-backdrop');
  if (!bd) {
    bd = document.createElement('div');
    bd.id = 'profile-backdrop';
    bd.addEventListener('pointerdown', function (e) { bd._pressOnSelf = e.target === bd; });
    bd.addEventListener('click', function (e) {
      if (e.target === bd && bd._pressOnSelf && document.elementFromPoint(e.clientX, e.clientY) === bd) {
        bd.classList.remove('show');
      }
    });
    uiRoot().appendChild(bd);
  }
  return bd;
}

function frame(html) {
  var bd = ensureBackdrop();
  bd.innerHTML = '<div class="lb-frame"><div class="lb-panel pf-panel">' + html + '</div></div>';
  bd.classList.add('show');
  return bd.querySelector('.pf-panel');
}

function btnRow(panel) {
  return panel.querySelector('.pf-btns');
}

function setBusy(panel, busy) {
  var btns = panel.querySelectorAll('button');
  for (var i = 0; i < btns.length; i++) btns[i].disabled = !!busy;
}

function showErr(panel, message) {
  var el = panel.querySelector('.pf-err');
  if (el) {
    el.textContent = message;
    el.hidden = false;
  }
  record('error', ['profile:', message]);
}

// ---------- views ----------

function renderLoading() {
  frame('<div class="pf-lead">' + esc(t('common.loading')) + '</div>');
}

function renderNoServer() {
  frame(
    '<div class="lb-ptitle">' + esc(t('pf.title')) + '</div>' +
    '<div class="pf-lead">' + esc(t('pf.noServer')) + '</div>'
  );
}

function renderGuest(status, opts) {
  opts = opts || {};
  var loginMode = !!opts.loginMode;
  var regMode = status && status.reg_mode === 'invite' ? 'invite' : 'open';
  var html =
    '<div class="lb-ptitle">' + esc(t('pf.title')) + '</div>' +
    '<div class="pf-lead">' + esc(loginMode ? t('pf.loginLead') : t('pf.lead')) + '</div>' +
    '<div class="pf-err" hidden></div>' +
    '<form id="pf-form">';
  if (!loginMode) {
    html +=
      '<label class="pf-label">' + esc(t('pf.nick')) + '</label>' +
      '<input class="pf-input" id="pf-nick" type="text" maxlength="20" value="' + esc(getLbName()) + '" placeholder="' + esc(t('pf.nickPh')) + '">' +
      '<label class="pf-label">' + esc(t('pf.emailLabel')) + '</label>' +
      '<input class="pf-input" id="pf-email" type="email" placeholder="' + esc(t('pf.emailPh')) + '">';
    if (regMode === 'invite') {
      html +=
        '<label class="pf-label">' + esc(t('pf.inviteLabel')) + '</label>' +
        '<input class="pf-input" id="pf-invite" type="text" placeholder="' + esc(t('pf.invitePh')) + '">';
    }
  } else {
    html +=
      '<label class="pf-label">' + esc(t('pf.nick')) + '</label>' +
      '<input class="pf-input" id="pf-nick" type="text" maxlength="20" placeholder="' + esc(t('pf.nickPh')) + '">' +
      '<label class="pf-label">' + esc(t('pf.recoveryLabel')) + '</label>' +
      '<input class="pf-input" id="pf-code" type="text" autocomplete="off" spellcheck="false" placeholder="' + esc(t('pf.recoveryPh')) + '">';
  }
  html +=
    '<div class="pf-btns">' +
    '<button class="pf-btn pf-primary" type="submit">' + esc(loginMode ? t('pf.login') : t('pf.register')) + '</button>' +
    '</div>' +
    '</form>' +
    '<button class="pf-link" id="pf-toggle" type="button">' + esc(loginMode ? t('pf.registerToggle') : t('pf.loginToggle')) + '</button>';
  var panel = frame(html);
  setBusy(panel, !!opts.busy);

  panel.querySelector('#pf-toggle').addEventListener('click', function () {
    renderGuest(status, { loginMode: !loginMode });
  });

  panel.querySelector('#pf-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var errEl = panel.querySelector('.pf-err');
    if (errEl) errEl.hidden = true;
    setBusy(panel, true);
    var after = function (p) {
      p.then(function (res) {
        if (loginMode) {
          statusCache = null;
          switchIdentity(); // session cookie set → reload to hydrate the account's saves
        } else {
          renderCode(res.recovery_code);
        }
      }).catch(function (err) {
        setBusy(panel, false);
        showErr(panel, errText(err.code));
      });
    };
    if (loginMode) {
      after(post('/session/login', {
        nickname: (panel.querySelector('#pf-nick').value || '').trim(),
        recovery_code: (panel.querySelector('#pf-code').value || '').trim(),
      }));
    } else {
      var input = {
        nickname: (panel.querySelector('#pf-nick').value || '').trim(),
        email: (panel.querySelector('#pf-email') ? panel.querySelector('#pf-email').value : '').trim(),
      };
      if (regMode === 'invite') input.invite = (panel.querySelector('#pf-invite').value || '').trim();
      after(post('/session/register', input));
    }
  });
}

/** One-time recovery code display (after register / regenerate): the only credential. */
function renderCode(code, isRegen) {
  var panel = frame(
    '<div class="lb-ptitle">' + esc(t('pf.codeTitle')) + '</div>' +
    '<div class="pf-lead pf-warn">' + esc(t('pf.codeLead')) + '</div>' +
    '<div class="pf-code" id="pf-code-text">' + esc(code) + '</div>' +
    '<div class="pf-btns">' +
    '<button class="pf-btn" id="pf-copy" type="button">' + esc(t('pf.copy')) + '</button>' +
    '<button class="pf-btn pf-primary" id="pf-saved" type="button">' + esc(t('pf.saved')) + '</button>' +
    '</div>'
  );
  panel.querySelector('#pf-copy').addEventListener('click', function () {
    copyText(code, panel.querySelector('#pf-copy'));
  });
  panel.querySelector('#pf-saved').addEventListener('click', function () {
    if (isRegen) renderDone(t('pf.regenDone'));
    else switchIdentity(); // first registration → reload so saves hydrate into the new account
  });
}

function renderDone(message) {
  var panel = frame(
    '<div class="lb-ptitle">' + esc(t('pf.title')) + '</div>' +
    '<div class="pf-lead">' + esc(message) + '</div>' +
    '<div class="pf-btns"><button class="pf-btn pf-primary" id="pf-close" type="button">' + esc(t('common.back')) + '</button></div>'
  );
  panel.querySelector('#pf-close').addEventListener('click', function () {
    document.getElementById('profile-backdrop').classList.remove('show');
  });
}

function renderAccount(status) {
  var acc = status.account;
  var purge = acc && acc.purge_at ? new Date(acc.purge_at) : null;
  var html =
    '<div class="lb-ptitle">' + esc(t('pf.title')) + '</div>' +
    '<div class="pf-nick">' + esc(acc.nickname) + '</div>' +
    '<div class="pf-row"><span class="pf-key">' + esc(t('pf.uid')) + '</span><span class="pf-val pf-mono">' + esc(acc.uid) + '</span></div>' +
    '<div class="pf-row"><span class="pf-key">' + esc(t('pf.emailLabel')) + '</span><span class="pf-val">' + esc(acc.email || '—') + '</span></div>' +
    '<div class="pf-note">' + esc(t('pf.boardNick')) + '</div>';
  if (purge) {
    html +=
      '<div class="pf-lead pf-warn">' + esc(t('pf.purgeWarn', { date: purge.toLocaleString() })) + '</div>' +
      '<div class="pf-btns"><button class="pf-btn pf-primary" id="pf-cancel-purge" type="button">' + esc(t('pf.cancelPurge')) + '</button></div>';
  }
  html +=
    '<div class="pf-err" hidden></div>' +
    '<div class="pf-actions">' +
    '<button class="pf-btn" id="pf-regen" type="button">' + esc(t('pf.regenerate')) + '</button>' +
    '<button class="pf-btn" id="pf-logout" type="button">' + esc(t('pf.logout')) + '</button>' +
    '<button class="pf-btn pf-danger" id="pf-delete" type="button">' + esc(t('pf.delete')) + '</button>' +
    '</div>';

  var panel = frame(html);
  if (purge) {
    panel.querySelector('#pf-cancel-purge').addEventListener('click', function () {
      post('/session/delete/cancel').then(function () {
        return fetchStatus(true);
      }).then(function (st) { renderAccount(st); }).catch(function (err) {
        showErr(panel, errText(err.code));
      });
    });
  }
  panel.querySelector('#pf-regen').addEventListener('click', function () {
    renderRegen(status);
  });
  panel.querySelector('#pf-logout').addEventListener('click', function () {
    renderConfirm(t('pf.logoutWarn'), function () {
      post('/session/logout').then(function () { switchIdentity(); }).catch(function (err) {
        showErr(panel, errText(err.code));
      });
    });
  });
  panel.querySelector('#pf-delete').addEventListener('click', function () {
    renderConfirm(t('pf.deleteWarn', { days: (status && status.delete_grace_days) || 7 }), function () {
      post('/session/delete').then(function () {
        renderDone(t('pf.deleteDone'));
      }).catch(function (err) {
        showErr(panel, errText(err.code));
      });
    });
  });
}

/** Inline confirm step (replaces the panel content; the game has no mid-run state to protect here). */
function renderConfirm(message, onYes) {
  var panel = frame(
    '<div class="pf-lead pf-warn">' + esc(message) + '</div>' +
    '<div class="pf-err" hidden></div>' +
    '<div class="pf-btns">' +
    '<button class="pf-btn" id="pf-no" type="button">' + esc(t('common.cancel')) + '</button>' +
    '<button class="pf-btn pf-danger" id="pf-yes" type="button">' + esc(t('pf.confirm')) + '</button>' +
    '</div>'
  );
  panel.querySelector('#pf-no').addEventListener('click', function () {
    fetchStatus(true).then(function (st) {
      if (st && st.account) renderAccount(st);
      else renderGuest(st);
    });
  });
  panel.querySelector('#pf-yes').addEventListener('click', function () {
    setBusy(panel, true);
    onYes();
  });
}

function renderRegen(status) {
  var panel = frame(
    '<div class="lb-ptitle">' + esc(t('pf.regenerate')) + '</div>' +
    '<div class="pf-lead">' + esc(t('pf.regenLead')) + '</div>' +
    '<div class="pf-err" hidden></div>' +
    '<label class="pf-label">' + esc(t('pf.recoveryLabel')) + '</label>' +
    '<input class="pf-input" id="pf-old-code" type="text" autocomplete="off" spellcheck="false" placeholder="' + esc(t('pf.recoveryPh')) + '">' +
    '<div class="pf-btns">' +
    '<button class="pf-btn" id="pf-back" type="button">' + esc(t('common.cancel')) + '</button>' +
    '<button class="pf-btn pf-primary" id="pf-go" type="button">' + esc(t('pf.generate')) + '</button>' +
    '</div>'
  );
  panel.querySelector('#pf-back').addEventListener('click', function () {
    if (status && status.account) renderAccount(status);
    else renderGuest(status);
  });
  panel.querySelector('#pf-go').addEventListener('click', function () {
    setBusy(panel, true);
    post('/session/recovery-code', { old_code: (panel.querySelector('#pf-old-code').value || '').trim() })
      .then(function (res) {
        renderCode(res.recovery_code, true);
      })
      .catch(function (err) {
        setBusy(panel, false);
        showErr(panel, errText(err.code));
      });
  });
}

/** Bridge entry: web-balatro:profile: → probe the local server, then render the matching view. */
export function openProfile() {
  renderLoading();
  fetchStatus().then(function (status) {
    if (!status) {
      renderNoServer();
      return;
    }
    if (status.account) renderAccount(status);
    else renderGuest(status);
  });
}
