/*
 * account.js — login gate + personal center popup (local accounts on the self-hosted server).
 *
 * Before the game boots, ensureAuthenticated() probes /api/local/session: when a local server is
 * present and nobody is logged in, a non-dismissable register/login gate blocks the game. Logging
 * in (or registering) sets the HttpOnly session cookie and reloads, so server save hydration binds
 * to the account's (uid, slot) data; logging in on another device restores the same saves.
 * The in-game personal center (web-balatro:profile:) shows account info, change password,
 * logout and deletion with grace period. Recovery codes belong to the online leaderboard only.
 */
import { t, esc, uiRoot, record, spinner, loadInfoHide } from './core.js';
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
    'email taken': 'pf.errEmailTaken',
    'invalid invite': 'pf.errInvite',
    'invite required': 'pf.errInviteRequired',
    'invalid credentials': 'pf.errCredentials',
    'unauthorized': 'pf.errCredentials',
    'invalid password': 'pf.errPassword',
    'invalid email': 'pf.errEmail',
    'invalid name': 'pf.errName',
    'too many requests': 'pf.errRate',
  };
  return t(map[code] || 'pf.errGeneric');
}

/** Identity changed → discard the per-slot sync journal and reload, so save hydration re-runs
 *  against the new storage (per-uid slots after login/register). */
function switchIdentity() {
  try { if (window.BalatroServerSync) window.BalatroServerSync.resetIdentity(); } catch (e) { }
  location.reload();
}

// ---------- popup scaffold (mirrors the leaderboard/about backdrops) ----------

function ensureBackdrop(locked) {
  var bd = document.getElementById('profile-backdrop');
  if (!bd) {
    bd = document.createElement('div');
    bd.id = 'profile-backdrop';
    bd.addEventListener('pointerdown', function (e) { bd._pressOnSelf = e.target === bd; });
    bd.addEventListener('click', function (e) {
      if (bd._locked) return;
      if (e.target === bd && bd._pressOnSelf && document.elementFromPoint(e.clientX, e.clientY) === bd) {
        bd.classList.remove('show');
      }
    });
    uiRoot().appendChild(bd);
  }
  bd._locked = !!locked;
  return bd;
}

function frame(html, locked) {
  var bd = ensureBackdrop(locked);
  bd.innerHTML = '<div class="lb-frame"><div class="lb-panel pf-panel">' + html + '</div></div>';
  bd.classList.add('show');
  return bd.querySelector('.pf-panel');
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
  frame('<div class="pf-lead">' + esc(t('common.loading')) + '</div>', true);
}

function renderNoServer() {
  frame(
    '<div class="lb-ptitle">' + esc(t('pf.title')) + '</div>' +
    '<div class="pf-lead">' + esc(t('pf.noServer')) + '</div>',
    true,
  );
}

function renderGuest(status, opts) {
  opts = opts || {};
  var loginMode = !!opts.loginMode;
  var locked = !!opts.locked;
  if (locked) {
    spinner.className = 'hidden';
    loadInfoHide();
  }
  var regMode = status && status.reg_mode === 'invite' ? 'invite' : 'open';
  var html =
    '<div class="lb-ptitle">' + esc(locked ? t('pf.gateTitle') : t('pf.title')) + '</div>' +
    '<div class="pf-lead">' + esc(locked ? t('pf.gateLead') : (loginMode ? t('pf.loginLead') : t('pf.lead'))) + '</div>' +
    '<div class="pf-err" hidden></div>' +
    '<form id="pf-form">';
  if (!loginMode) {
    html +=
      '<label class="pf-label">' + esc(t('pf.nick')) + '</label>' +
      '<input class="pf-input" id="pf-nick" type="text" maxlength="20" value="' + esc(getLbName()) + '" placeholder="' + esc(t('pf.nickPh')) + '">' +
      '<label class="pf-label">' + esc(t('pf.emailLabel')) + '</label>' +
      '<input class="pf-input" id="pf-email" type="email" placeholder="' + esc(t('pf.emailPh')) + '">' +
      '<label class="pf-label">' + esc(t('pf.passwordLabel')) + '</label>' +
      '<input class="pf-input" id="pf-password" type="password" autocomplete="new-password" placeholder="' + esc(t('pf.passwordPh')) + '">';
    if (regMode === 'invite') {
      html +=
        '<label class="pf-label">' + esc(t('pf.inviteLabel')) + '</label>' +
        '<input class="pf-input" id="pf-invite" type="text" placeholder="' + esc(t('pf.invitePh')) + '">';
    }
  } else {
    html +=
      '<label class="pf-label">' + esc(t('pf.accountLabel')) + '</label>' +
      '<input class="pf-input" id="pf-account" type="text" autocomplete="username" placeholder="' + esc(t('pf.accountPh')) + '">' +
      '<label class="pf-label">' + esc(t('pf.passwordLabel')) + '</label>' +
      '<input class="pf-input" id="pf-password" type="password" autocomplete="current-password" placeholder="' + esc(t('pf.passwordPh')) + '">';
  }
  html +=
    '<div class="pf-btns">' +
    '<button class="pf-btn pf-primary" type="submit">' + esc(loginMode ? t('pf.login') : t('pf.register')) + '</button>' +
    '</div>' +
    '</form>' +
    '<button class="pf-link" id="pf-toggle" type="button">' + esc(loginMode ? t('pf.registerToggle') : t('pf.loginToggle')) + '</button>';
  var panel = frame(html, locked);
  setBusy(panel, !!opts.busy);

  panel.querySelector('#pf-toggle').addEventListener('click', function () {
    renderGuest(status, { loginMode: !loginMode, locked: locked });
  });

  panel.querySelector('#pf-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var errEl = panel.querySelector('.pf-err');
    if (errEl) errEl.hidden = true;
    setBusy(panel, true);
    var req;
    if (loginMode) {
      req = post('/session/login', {
        account: (panel.querySelector('#pf-account').value || '').trim(),
        password: panel.querySelector('#pf-password').value || '',
      });
    } else {
      var input = {
        nickname: (panel.querySelector('#pf-nick').value || '').trim(),
        email: (panel.querySelector('#pf-email') ? panel.querySelector('#pf-email').value : '').trim(),
        password: panel.querySelector('#pf-password').value || '',
      };
      if (regMode === 'invite') input.invite = (panel.querySelector('#pf-invite').value || '').trim();
      req = post('/session/register', input);
    }
    req.then(function () {
      statusCache = null;
      switchIdentity(); // session cookie set → reload to hydrate the account's saves
    }).catch(function (err) {
      setBusy(panel, false);
      showErr(panel, errText(err.code));
    });
  });
}

function renderDone(message) {
  var panel = frame(
    '<div class="lb-ptitle">' + esc(t('pf.title')) + '</div>' +
    '<div class="pf-lead">' + esc(message) + '</div>' +
    '<div class="pf-btns"><button class="pf-btn pf-primary" id="pf-close" type="button">' + esc(t('common.back')) + '</button></div>',
    true,
  );
  panel.querySelector('#pf-close').addEventListener('click', function () {
    fetchStatus(true).then(function (st) {
      if (st && st.account) renderAccount(st);
      else renderGuest(st, { locked: true, loginMode: true });
    });
  });
}

function renderAccount(status) {
  var acc = status.account;
  var purge = acc && acc.purge_at ? new Date(acc.purge_at) : null;
  var html =
    '<div class="lb-ptitle">' + esc(t('pf.title')) + '</div>' +
    '<div class="pf-nick">' + esc(acc.nickname) + '</div>' +
    '<div class="pf-info">' +
      '<span class="pf-key">' + esc(t('pf.uid')) + '</span><span class="pf-val pf-mono">' + esc(acc.uid) + '</span>' +
      '<span class="pf-key">' + esc(t('pf.emailLabel')) + '</span><span class="pf-val">' + esc(acc.email || '—') + '</span>' +
    '</div>' +
    '<div class="pf-note">' + esc(t('pf.boardNick')) + '</div>';
  if (purge) {
    html +=
      '<div class="pf-lead pf-warn">' + esc(t('pf.purgeWarn', { date: purge.toLocaleString() })) + '</div>' +
      '<div class="pf-btns"><button class="pf-btn pf-primary" id="pf-cancel-purge" type="button">' + esc(t('pf.cancelPurge')) + '</button></div>';
  }
  if (acc.is_admin) {
    html += '<button class="pf-btn pf-primary pf-admin-open" id="pf-admin" type="button">' + esc(t('adm.title')) + '</button>';
  }
  html +=
    '<div class="pf-err" hidden></div>' +
    '<div class="pf-actions">' +
    '<button class="pf-btn" id="pf-password" type="button">' + esc(t('pf.changePassword')) + '</button>' +
    '<button class="pf-btn" id="pf-logout" type="button">' + esc(t('pf.logout')) + '</button>' +
    '<button class="pf-btn pf-danger" id="pf-delete" type="button">' + esc(t('pf.delete')) + '</button>' +
    '</div>';

  var panel = frame(html, false);
  var adminBtn = panel.querySelector('#pf-admin');
  if (adminBtn) {
    adminBtn.addEventListener('click', function () {
      window.open(LB_LOCAL_BASE + '/admin/', '_blank');
    });
  }
  if (purge) {
    panel.querySelector('#pf-cancel-purge').addEventListener('click', function () {
      post('/session/delete/cancel').then(function () {
        return fetchStatus(true);
      }).then(function (st) { renderAccount(st); }).catch(function (err) {
        showErr(panel, errText(err.code));
      });
    });
  }
  panel.querySelector('#pf-password').addEventListener('click', function () {
    renderChangePassword(status);
  });
  panel.querySelector('#pf-logout').addEventListener('click', function () {
    renderConfirm(t('pf.logoutWarn'), function () {
      // Identity switch: the game must not keep running under a stale identity (its autosaves
      // would hit the wrong storage and trip the 412 conflict notice). Reload like login/register;
      // ensureAuthenticated() then shows the login gate.
      post('/session/logout').then(function () {
        statusCache = null;
        switchIdentity();
      }).catch(function (err) {
        showErr(panel, errText(err.code));
      });
    });
  });
  panel.querySelector('#pf-delete').addEventListener('click', function () {
    renderConfirm(t('pf.deleteWarn', { days: (status && status.delete_grace_days) || 7 }), function () {
      post('/session/delete').then(function () {
        statusCache = null;
        renderDone(t('pf.deleteDone'));
      }).catch(function (err) {
        showErr(panel, errText(err.code));
      });
    });
  });
}

/** Inline confirm step (replaces the panel content). */
function renderConfirm(message, onYes) {
  var panel = frame(
    '<div class="pf-lead pf-warn">' + esc(message) + '</div>' +
    '<div class="pf-err" hidden></div>' +
    '<div class="pf-btns">' +
    '<button class="pf-btn" id="pf-no" type="button">' + esc(t('common.cancel')) + '</button>' +
    '<button class="pf-btn pf-danger" id="pf-yes" type="button">' + esc(t('pf.confirm')) + '</button>' +
    '</div>',
    false,
  );
  panel.querySelector('#pf-no').addEventListener('click', function () {
    fetchStatus(true).then(function (st) {
      if (st && st.account) renderAccount(st);
      else renderGuest(st, { loginMode: true });
    });
  });
  panel.querySelector('#pf-yes').addEventListener('click', function () {
    setBusy(panel, true);
    onYes();
  });
}

function renderChangePassword(status) {
  var panel = frame(
    '<div class="lb-ptitle">' + esc(t('pf.changePassword')) + '</div>' +
    '<div class="pf-err" hidden></div>' +
    '<form id="pf-pw-form">' +
    '<label class="pf-label">' + esc(t('pf.oldPassword')) + '</label>' +
    '<input class="pf-input" id="pf-old-pw" type="password" autocomplete="current-password">' +
    '<label class="pf-label">' + esc(t('pf.newPassword')) + '</label>' +
    '<input class="pf-input" id="pf-new-pw" type="password" autocomplete="new-password" placeholder="' + esc(t('pf.passwordPh')) + '">' +
    '<div class="pf-btns">' +
    '<button class="pf-btn" id="pf-back" type="button">' + esc(t('common.cancel')) + '</button>' +
    '<button class="pf-btn pf-primary" type="submit">' + esc(t('pf.changePassword')) + '</button>' +
    '</div>' +
    '</form>',
    false,
  );
  panel.querySelector('#pf-back').addEventListener('click', function () { renderAccount(status); });
  panel.querySelector('#pf-pw-form').addEventListener('submit', function (e) {
    e.preventDefault();
    setBusy(panel, true);
    post('/session/password', {
      old_password: panel.querySelector('#pf-old-pw').value || '',
      new_password: panel.querySelector('#pf-new-pw').value || '',
    }).then(function () {
      renderDone(t('pf.changeDone'));
    }).catch(function (err) {
      setBusy(panel, false);
      showErr(panel, errText(err.code));
    });
  });
}

/** Boot gate: resolves true when the game may start, false when the login gate is shown. */
export function ensureAuthenticated() {
  return fetchStatus(true).then(function (status) {
    if (!status) return true; // no local server: browser IndexedDB only, no gate
    if (status.account) return true;
    // The gate opens in login mode by default; "no account yet?" switches to register.
    renderGuest(status, { locked: true, loginMode: true });
    return false;
  });
}

/** Bridge entry: web-balatro:profile: → probe the local server, then render the matching view. */
export function openProfile() {
  var bd = document.getElementById('profile-backdrop');
  if (bd && bd._locked) return; // never replace the boot gate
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
