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
import { LB_LOCAL_BASE, getLbName, setLbName, deviceCid, setLocalAccount } from './player.js';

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
    syncAccountState(res);
    return res;
  } catch (e) {
    return null;
  }
}

var onlineBindDone = false;

/** Keep the page-side board name in sync with the account and bind this browser's cloud ID once. */
function syncAccountState(status) {
  var account = status && status.account ? status.account : null;
  setLocalAccount(account);
  if (!account) return;
  setLbName(account.nickname);
  if (onlineBindDone) return;
  onlineBindDone = true;
  post('/online/bind', { cid: deviceCid() }).catch(function () {
    onlineBindDone = false; // retry on the next status probe; online calls also bind lazily
  });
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
      err.data = res;
      throw err;
    }
    return res;
  });
}

function errText(code, data) {
  if (code === 'rename cooldown') {
    return t('pf.renameCooldown', { d: (data && data.remain_days) || 1 });
  }
  var map = {
    'username taken': 'pf.errUsernameTaken',
    'invalid username': 'pf.errInvalidUsername',
    'nickname taken': 'pf.errTaken',
    'online name taken': 'pf.errOnlineTaken',
    'online unavailable': 'pf.errOnlineDown',
    'account locked': 'pf.errLocked',
    'cannot delete owner': 'pf.ownerNoDelete',
    'email taken': 'pf.errEmailTaken',
    'invalid invite': 'pf.errInvite',
    'invite required': 'pf.errInviteRequired',
    'invalid credentials': 'pf.errCredentials',
    'unauthorized': 'pf.errCredentials',
    'invalid password': 'pf.errPassword',
    'invalid email': 'pf.errEmail',
    'invalid name': 'pf.errName',
    'invalid reset code': 'pf.errResetCode',
    'smtp not configured': 'pf.forgotNoSmtp',
    'mail delivery failed': 'pf.errMail',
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

function frame(html, locked, onBack) {
  var bd = ensureBackdrop(locked);
  var back = locked ? '' : '<button class="pf-back" id="pf-close" type="button">' + esc(t('common.back')) + '</button>';
  bd.innerHTML = '<div class="lb-frame"><div class="lb-panel pf-panel">' + html + back + '</div></div>';
  bd.classList.add('show');
  if (!locked) {
    bd.querySelector('#pf-close').addEventListener('click', function () {
      if (onBack) onBack();
      else bd.classList.remove('show');
    });
  }
  return bd.querySelector('.pf-panel');
}

/** Locked views (boot gate and its sub-screens) need their own back button; unlocked views get #pf-close from frame(). */
function lockedBackRow(locked) {
  return locked ? '<div class="pf-btns"><button class="pf-btn pf-primary" id="pf-forgot-back" type="button">' + esc(t('common.back')) + '</button></div>' : '';
}

function bindLockedBack(panel, locked, onBack) {
  if (!locked) return;
  panel.querySelector('#pf-forgot-back').addEventListener('click', onBack);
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
    false,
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
      '<label class="pf-label">' + esc(t('pf.usernameLabel')) + '</label>' +
      '<input class="pf-input" id="pf-username" type="text" maxlength="20" autocomplete="username" autocapitalize="off" spellcheck="false" placeholder="' + esc(t('pf.usernamePh')) + '">' +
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
    '<button class="pf-link" id="pf-toggle" type="button">' + esc(loginMode ? t('pf.registerToggle') : t('pf.loginToggle')) + '</button>' +
    (loginMode ? '<button class="pf-link" id="pf-forgot" type="button">' + esc(t('pf.forgot')) + '</button>' : '');
  var panel = frame(html, locked);
  setBusy(panel, !!opts.busy);

  panel.querySelector('#pf-toggle').addEventListener('click', function () {
    renderGuest(status, { loginMode: !loginMode, locked: locked });
  });
  var forgotBtn = panel.querySelector('#pf-forgot');
  if (forgotBtn) {
    forgotBtn.addEventListener('click', function () {
      openForgot(status, {
        locked: locked,
        onBack: function () { renderGuest(status, { loginMode: true, locked: locked }); },
      });
    });
  }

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
        username: (panel.querySelector('#pf-username').value || '').trim(),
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

// ---------- inline editors (nickname / email) ----------
// Small SVG icons: the game CJK font has no pencil/check/cross glyphs, so no text glyphs are used.
var ICON_PEN = '<svg class="pf-ico" viewBox="0 0 16 16" width="11" height="11" aria-hidden="true"><path d="M11.2 1.6l3.2 3.2L5 14.2l-4 1 1-4 9.2-9.6z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/></svg>';
var ICON_OK = '<svg class="pf-ico" viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M2.5 8.5l4 4 7-9" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
var ICON_NO = '<svg class="pf-ico" viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M3 3l10 10M13 3L3 13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';

function inlineButtons() {
  return '<button class="pf-btn pf-primary pf-inline-btn" type="submit" title="' + esc(t('pf.confirm')) + '">' + ICON_OK + '</button>' +
    '<button class="pf-btn pf-inline-btn" type="button" data-pf-cancel title="' + esc(t('common.cancel')) + '">' + ICON_NO + '</button>';
}

function afterAccountSave(status, message) {
  statusCache = null;
  return fetchStatus(true).then(function (st) {
    if (st && st.account) renderAccount(st, message);
    else renderGuest(st, { loginMode: true });
  });
}

function startNickEdit(panel, status) {
  var acc = status.account;
  var row = panel.querySelector('#pf-nick-row');
  if (!row || row.querySelector('form')) return;
  var left = renameCooldownDaysLeft(status);
  row.innerHTML =
    '<form class="pf-inline" id="pf-nick-inline">' +
    '<input class="pf-input pf-edit-input" id="pf-new-nick" type="text" maxlength="20" autocomplete="off" value="' + esc(acc.nickname) + '">' +
    inlineButtons() +
    '</form>' +
    (left > 0 ? '<div class="pf-inline-warn">' + esc(t('pf.renameCooldown', { d: left })) + '</div>' : '') +
    '<div class="pf-inline-note">' + esc(t('pf.renameLead')) + '</div>';
  var input = row.querySelector('#pf-new-nick');
  input.focus();
  input.select();
  input.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') renderAccount(status);
  });
  row.querySelector('[data-pf-cancel]').addEventListener('click', function () { renderAccount(status); });
  row.querySelector('#pf-nick-inline').addEventListener('submit', function (e) {
    e.preventDefault();
    setBusy(panel, true);
    post('/session/nickname', { nickname: (input.value || '').trim() })
      .then(function () { return afterAccountSave(status, t('pf.renameDone')); })
      .catch(function (err) {
        setBusy(panel, false);
        showErr(panel, errText(err.code, err.data));
      });
  });
}

function startEmailEdit(panel, status) {
  var acc = status.account;
  var row = panel.querySelector('#pf-email-val');
  if (!row || row.querySelector('form')) return;
  row.innerHTML =
    '<form class="pf-inline" id="pf-email-inline">' +
    '<input class="pf-input pf-edit-input" id="pf-new-email" type="email" maxlength="254" autocomplete="email" spellcheck="false" placeholder="' + esc(t('pf.emailPh')) + '" value="' + esc(acc.email || '') + '">' +
    inlineButtons() +
    '</form>';
  var input = row.querySelector('#pf-new-email');
  input.focus();
  input.select();
  input.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') renderAccount(status);
  });
  row.querySelector('[data-pf-cancel]').addEventListener('click', function () { renderAccount(status); });
  row.querySelector('#pf-email-inline').addEventListener('submit', function (e) {
    e.preventDefault();
    setBusy(panel, true);
    post('/session/email', { email: (input.value || '').trim() })
      .then(function () { return afterAccountSave(status, t('pf.emailDone')); })
      .catch(function (err) {
        setBusy(panel, false);
        showErr(panel, errText(err.code, err.data));
      });
  });
}

function renderAccount(status, notice) {
  var acc = status.account;
  var purge = acc && acc.purge_at ? new Date(acc.purge_at) : null;
  // The site owner (main admin) can never delete its account: the site must always keep an owner.
  var ownerAccount = !!(acc && (acc.is_owner || acc.role === 'owner'));
  var editTip = ' title="' + esc(t('pf.tapEdit')) + '"';
  var html =
    '<div class="lb-ptitle">' + esc(t('pf.title')) + '</div>' +
    '<div class="pf-nick pf-editable" id="pf-nick-row" data-pf-edit="nick"' + editTip + '>' +
      esc(acc.nickname) + '<span class="pf-edit-btn">' + ICON_PEN + '</span>' +
    '</div>' +
    '<div class="pf-info">' +
      '<span class="pf-key">' + esc(t('pf.usernameLabel')) + '</span><span class="pf-val pf-mono">' + esc(acc.username || '—') + '</span>' +
      '<span class="pf-key">' + esc(t('pf.uid')) + '</span><span class="pf-val pf-mono">' + esc(acc.uid) + '</span>' +
      '<span class="pf-key">' + esc(t('pf.emailLabel')) + '</span><span class="pf-val pf-editable" id="pf-email-val" data-pf-edit="email"' + editTip + '>' +
        esc(acc.email || '—') + '<span class="pf-edit-btn">' + ICON_PEN + '</span></span>' +
    '</div>';
  if (notice) {
    html += '<div class="pf-note pf-ok">' + esc(notice) + '</div>';
  }
  if (purge) {
    html +=
      '<div class="pf-lead pf-warn">' + esc(t('pf.purgeWarn', { date: purge.toLocaleString() })) + '</div>' +
      '<div class="pf-btns"><button class="pf-btn pf-primary" id="pf-cancel-purge" type="button">' + esc(t('pf.cancelPurge')) + '</button></div>';
  }
  // Row 1: delete + admin panel (admins); row 2: change password + logout.
  var actions =
    '<button class="pf-btn pf-danger" id="pf-delete" type="button"' +
      (ownerAccount ? ' disabled title="' + esc(t('pf.ownerNoDelete')) + '"' : '') + '>' + esc(t('pf.delete')) + '</button>';
  if (acc.is_admin) {
    actions += '<button class="pf-btn pf-primary pf-admin-open" id="pf-admin" type="button">' + esc(t('adm.title')) + '</button>';
  }
  actions +=
    '<button class="pf-btn" id="pf-password" type="button">' + esc(t('pf.changePassword')) + '</button>' +
    '<button class="pf-btn" id="pf-logout" type="button">' + esc(t('pf.logout')) + '</button>';
  html +=
    '<div class="pf-err" hidden></div>' +
    '<div class="pf-actions' + (acc.is_admin ? '' : ' pf-actions-solo') + '">' + actions + '</div>';

  var panel = frame(html, false);
  panel.querySelectorAll('[data-pf-edit]').forEach(function (wrap) {
    wrap.addEventListener('click', function () {
      var kind = wrap.getAttribute('data-pf-edit');
      if (wrap.querySelector('form')) return; // already editing this row
      // only one inline editor at a time: opening the other row first resets the panel,
      // then the clicked row re-opens fresh (unsaved input is discarded, like Esc)
      if (panel.querySelector('.pf-inline')) {
        var fresh = renderAccount(status);
        if (kind === 'nick') startNickEdit(fresh, status);
        else startEmailEdit(fresh, status);
        return;
      }
      if (kind === 'nick') startNickEdit(panel, status);
      else startEmailEdit(panel, status);
    });
  });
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
  return panel;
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

/** Days left on the rename cooldown, or 0 when a rename is currently allowed. */
function renameCooldownDaysLeft(status) {
  var acc = status && status.account;
  var days = Number(status && status.rename_cooldown_days) || 0;
  if (!acc || !acc.last_rename_at || days <= 0) return 0;
  var until = Date.parse(acc.last_rename_at) + days * 86400000;
  return Math.max(0, Math.ceil((until - Date.now()) / 86400000));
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
    '</form>' +
    '<button class="pf-link" id="pf-forgot" type="button">' + esc(t('pf.forgot')) + '</button>',
    false,
  );
  panel.querySelector('#pf-back').addEventListener('click', function () { renderAccount(status); });
  panel.querySelector('#pf-forgot').addEventListener('click', function () {
    openForgot(status, {
      locked: false,
      onBack: function () { renderChangePassword(status); },
    });
  });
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

// ---------- forgot password (SMTP self-service, otherwise contact an admin) ----------

function openForgot(status, opts) {
  if (status && status.smtp_configured) renderForgot(status, opts);
  else renderForgotNoSmtp(opts);
}

function renderForgotNoSmtp(opts) {
  var panel = frame(
    '<div class="lb-ptitle">' + esc(t('pf.forgot')) + '</div>' +
    '<div class="pf-lead">' + esc(t('pf.forgotNoSmtp')) + '</div>' +
    lockedBackRow(opts.locked),
    opts.locked,
    opts.onBack,
  );
  bindLockedBack(panel, opts.locked, opts.onBack);
}

function renderForgot(status, opts) {
  var email = (status && status.account && status.account.email) || '';
  var panel = frame(
    '<div class="lb-ptitle">' + esc(t('pf.forgot')) + '</div>' +
    '<div class="pf-lead">' + esc(t('pf.forgotLead')) + '</div>' +
    '<div class="pf-err" hidden></div>' +
    '<form id="pf-forgot-form">' +
    '<label class="pf-label">' + esc(t('pf.forgotEmail')) + '</label>' +
    '<input class="pf-input" id="pf-forgot-email" type="email" autocomplete="email" value="' + esc(email) + '">' +
    '<div class="pf-btns"><button class="pf-btn pf-primary" type="submit">' + esc(t('pf.forgotSend')) + '</button></div>' +
    '</form>' +
    lockedBackRow(opts.locked),
    opts.locked,
    opts.onBack,
  );
  bindLockedBack(panel, opts.locked, opts.onBack);
  panel.querySelector('#pf-forgot-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var addr = (panel.querySelector('#pf-forgot-email').value || '').trim();
    var errEl = panel.querySelector('.pf-err');
    errEl.hidden = true;
    setBusy(panel, true);
    post('/password/forgot', { email: addr }).then(function () {
      renderForgotCode(addr, opts);
    }).catch(function (err) {
      setBusy(panel, false);
      showErr(panel, errText(err.code));
    });
  });
}

function renderForgotCode(email, opts) {
  var panel = frame(
    '<div class="lb-ptitle">' + esc(t('pf.forgot')) + '</div>' +
    '<div class="pf-lead">' + esc(t('pf.forgotSent')) + '</div>' +
    '<div class="pf-err" hidden></div>' +
    '<form id="pf-reset-form">' +
    '<label class="pf-label">' + esc(t('pf.forgotCode')) + '</label>' +
    '<input class="pf-input" id="pf-forgot-code" type="text" autocomplete="one-time-code" maxlength="24" placeholder="XXXXX-XXXXX">' +
    '<label class="pf-label">' + esc(t('pf.forgotNewPw')) + '</label>' +
    '<input class="pf-input" id="pf-forgot-new" type="password" autocomplete="new-password" placeholder="' + esc(t('pf.passwordPh')) + '">' +
    '<div class="pf-btns"><button class="pf-btn pf-primary" type="submit">' + esc(t('pf.forgotSubmit')) + '</button></div>' +
    '</form>' +
    lockedBackRow(opts.locked),
    opts.locked,
    opts.onBack,
  );
  bindLockedBack(panel, opts.locked, opts.onBack);
  panel.querySelector('#pf-reset-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var errEl = panel.querySelector('.pf-err');
    errEl.hidden = true;
    setBusy(panel, true);
    post('/password/reset', {
      email: email,
      code: (panel.querySelector('#pf-forgot-code').value || '').trim(),
      password: panel.querySelector('#pf-forgot-new').value || '',
    }).then(function () {
      renderForgotDone();
    }).catch(function (err) {
      setBusy(panel, false);
      showErr(panel, errText(err.code));
    });
  });
}

function renderForgotDone() {
  frame(
    '<div class="lb-ptitle">' + esc(t('pf.title')) + '</div>' +
    '<div class="pf-lead">' + esc(t('pf.forgotDone')) + '</div>' +
    '<div class="pf-btns"><button class="pf-btn pf-primary" id="pf-done-login" type="button">' + esc(t('pf.login')) + '</button></div>',
    true,
  ).querySelector('#pf-done-login').addEventListener('click', switchIdentity);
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
