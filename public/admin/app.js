/*
 * app.js — admin panel page (self-hosted local server).
 * Served at /admin/ and opened in its own tab from the About popup or the admin bridge.
 * Auth is the regular account session (bl_session cookie): anonymous visitors are sent to the
 * game page to sign in, non-admins see a notice, and admins get five tabs
 * (settings / feedback / invites / accounts / scores). Only logged-in accounts can play, so the
 * score views list account rows only — there are no guest rows. Nothing sensitive is rendered.
 */
(function () {
  'use strict';

  // The page lives at <base>/admin/ (or <base>/admin/index.html): strip that tail to reach the API.
  var BASE = (function () {
    var p = location.pathname || '/';
    return p.replace(/\/admin(\/index\.html)?\/?$/, '').replace(/\/$/, '');
  })();
  var API = BASE + '/api/local/admin';
  var SESSION_API = BASE + '/api/local/session';

  var root = document.getElementById('admin-root');
  var subEl = document.getElementById('adm-sub');
  var backEl = document.getElementById('adm-back');

  var TAB_ORDER = ['settings', 'tickets', 'invites', 'accounts', 'scores'];
  var TAB_KEYS = {
    settings: 'adm.tabSettings',
    tickets: 'adm.tabTickets',
    invites: 'adm.tabInvites',
    accounts: 'adm.tabAccounts',
    scores: 'adm.tabScores',
  };
  // Permission key required by each tab (accounts is also open to the `admins` permission).
  var TAB_PERM = {
    settings: 'settings',
    tickets: 'tickets',
    invites: 'invites',
    accounts: 'accounts',
    scores: 'scores',
  };
  var ALL_PERMS = ['accounts', 'invites', 'tickets', 'scores', 'settings', 'admins'];
  var PERM_KEYS = {
    accounts: 'adm.permAccounts',
    invites: 'adm.permInvites',
    tickets: 'adm.permTickets',
    scores: 'adm.permScores',
    settings: 'adm.permSettings',
    admins: 'adm.permAdmins',
  };

  var state = { tab: 'settings', account: null };
  var bodyEl = null;
  var titleEl = null;
  var statusEl = null;

  // ---------- helpers ----------

  function t(key, vars) { return window.BalatroUI ? BalatroUI.t(key, vars) : key; }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function fmtDate(iso) {
    return typeof iso === 'string' && iso.length >= 16 ? iso.replace('T', ' ').slice(0, 16) : '—';
  }

  function daysUntil(iso) {
    var ms = Date.parse(iso) - Date.now();
    return Math.max(0, Math.ceil(ms / 86400000));
  }

  function api(method, path, body) {
    return fetch(API + path, {
      method: method,
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      cache: 'no-store',
      credentials: 'same-origin',
    }).then(function (r) {
      return r.json().catch(function () { return null; }).then(function (res) {
        if (!r.ok || !res || res.ok !== true) {
          var err = new Error(res && res.error ? res.error : 'HTTP ' + r.status);
          err.status = r.status;
          err.data = res;
          throw err;
        }
        return res;
      });
    });
  }

  function errText(err) {
    var code = err && err.message ? err.message : '';
    if (code === 'cannot delete self') return t('adm.cannotDeleteSelf');
    if (code === 'cannot delete owner') return t('pf.ownerNoDelete');
    if (code === 'cannot modify owner') return t('adm.cannotTouchOwner');
    if (code === 'cannot grant permission') return t('adm.errCannotGrant');
    if (code === 'target unavailable') return t('adm.errTargetUnavailable');
    if (err && err.status === 401) return t('adm.lead');
    if (err && err.status === 403) return code === 'forbidden' ? t('adm.noPerm') : t('adm.notAdmin');
    return t('adm.errGeneric');
  }

  /** Map account-edit / lock error codes to player-facing messages (shown inside the edit dialog). */
  function accountErrText(err) {
    var code = err && err.message ? err.message : '';
    var data = (err && err.data) || {};
    if (code === 'rename cooldown') return t('pf.renameCooldown', { d: data.remain_days || 1 });
    if (code === 'username taken') return t('pf.errUsernameTaken');
    if (code === 'invalid username') return t('pf.errInvalidUsername');
    if (code === 'nickname taken') return t('pf.errTaken');
    if (code === 'online name taken') return t('pf.errOnlineTaken');
    if (code === 'email taken') return t('pf.errEmailTaken');
    if (code === 'invalid name') return t('pf.errName');
    if (code === 'invalid email') return t('pf.errEmail');
    if (code === 'invalid password') return t('pf.errPassword');
    if (code === 'online unavailable') return t('pf.errOnlineDown');
    if (code === 'cannot lock self') return t('adm.cannotLockSelf');
    if (code === 'cannot delete self') return t('adm.cannotDeleteSelf');
    if (code === 'cannot delete owner') return t('pf.ownerNoDelete');
    if (code === 'cannot modify owner') return t('adm.cannotTouchOwner');
    if (code === 'cannot modify self') return t('adm.permSelf');
    if (code === 'cannot grant permission') return t('adm.errCannotGrant');
    if (code === 'target unavailable') return t('adm.errTargetUnavailable');
    if (err && err.status === 404) return t('adm.errGeneric');
    if (err && err.status === 401) return t('adm.lead');
    if (err && err.status === 403) return code === 'forbidden' ? t('adm.noPerm') : t('adm.notAdmin');
    return t('adm.errGeneric');
  }

  function copyText(text, btn) {
    var done = function () {
      if (!btn) return;
      var original = btn.getAttribute('data-label') || btn.textContent;
      btn.setAttribute('data-label', original);
      btn.textContent = t('adm.copied');
      setTimeout(function () {
        if (btn.isConnected) btn.textContent = original;
      }, 1600);
    };
    var fallback = function () {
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
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, function () { fallback(); done(); });
    } else {
      fallback();
      done();
    }
  }

  /** Two-step destructive button: first click arms it, second click (within 4s) fires. */
  function armButton(btn, label) {
    if (btn.getAttribute('data-armed') === '1') return true;
    btn.setAttribute('data-armed', '1');
    btn.classList.add('armed');
    var original = btn.textContent;
    btn.textContent = label;
    setTimeout(function () {
      if (btn.isConnected) {
        btn.removeAttribute('data-armed');
        btn.classList.remove('armed');
        btn.textContent = original;
      }
    }, 4000);
    return false;
  }

  // ---------- role & permission helpers ----------

  /** Site owner (main admin): has every permission and cannot be modified by co-admins. */
  function isOwner() {
    var acc = state.account;
    return !!(acc && (acc.is_owner === true || acc.role === 'owner'));
  }

  /** Effective permission of the signed-in account (the owner has all of them). */
  function hasPerm(perm) {
    var acc = state.account;
    if (!acc) return false;
    if (isOwner()) return true;
    if (acc.role === 'admin') return (acc.permissions || []).indexOf(perm) !== -1;
    return false;
  }

  function canSeeTab(tab) {
    if (tab === 'accounts') return hasPerm('accounts') || hasPerm('admins');
    return hasPerm(TAB_PERM[tab]);
  }

  function visibleTabs() {
    return TAB_ORDER.filter(canSeeTab);
  }

  // ---------- page chrome ----------

  function setHeader() {
    document.title = t('adm.title') + ' · Balatro';
    if (subEl) subEl.textContent = t('adm.title') + (state.account ? ' · ' + state.account.nickname : '');
    if (backEl) {
      backEl.textContent = t('adm.back');
      backEl.href = BASE + '/';
    }
  }

  function notice(text, actionHtml) {
    root.innerHTML =
      '<div class="panel adm-notice">' +
        '<h2>' + esc(t('adm.title')) + '</h2>' +
        '<p class="muted">' + esc(text) + '</p>' +
        (actionHtml || '') +
      '</div>';
  }

  function renderLoadFail() {
    notice(t('adm.disabled'));
  }

  function renderNeedLogin() {
    notice(t('adm.lead'), '<div class="adm-actions"><a class="btn primary" href="' + esc(BASE + '/') + '">' + esc(t('adm.openProfile')) + '</a></div>');
  }

  function renderNotAdmin() {
    notice(t('adm.notAdmin'));
  }

  function setStatus(text, ok) {
    if (!statusEl) return;
    if (!text) {
      statusEl.hidden = true;
      statusEl.textContent = '';
      statusEl.className = 'status';
      return;
    }
    statusEl.hidden = false;
    statusEl.textContent = text;
    statusEl.className = 'status ' + (ok ? 'ok' : 'err');
  }

  function fail(err) {
    if (err && err.status === 401) { renderNeedLogin(); return; }
    if (err && err.status === 403 && err.message !== 'forbidden') { renderNotAdmin(); return; }
    if (bodyEl) bodyEl.innerHTML = '<div class="empty">' + esc(errText(err)) + '</div>';
  }

  // ---------- panel shell ----------

  function renderPanel() {
    var tabs = visibleTabs();
    if (tabs.length === 0) {
      notice(t('adm.noPerm'));
      return;
    }
    if (tabs.indexOf(state.tab) === -1) state.tab = tabs[0];
    root.innerHTML =
      '<div class="tabs" id="adm-tabs">' +
        tabs.map(function (k) {
          return '<button class="tab' + (k === state.tab ? ' active' : '') + '" data-tab="' + k + '">' + esc(t(TAB_KEYS[k])) + '</button>';
        }).join('') +
      '</div>' +
      '<div class="panel adm-panel">' +
        '<h2 id="adm-title">' + esc(t(TAB_KEYS[state.tab])) + '</h2>' +
        '<div class="status" id="adm-status" hidden></div>' +
        '<div id="adm-body"></div>' +
      '</div>';

    var tabsEl = document.getElementById('adm-tabs');
    bodyEl = document.getElementById('adm-body');
    titleEl = document.getElementById('adm-title');
    statusEl = document.getElementById('adm-status');

    tabsEl.addEventListener('click', function (e) {
      var btn = e.target.closest('.tab');
      if (!btn) return;
      var tab = btn.getAttribute('data-tab');
      if (tab === state.tab) return;
      state.tab = tab;
      var all = tabsEl.querySelectorAll('.tab');
      for (var i = 0; i < all.length; i++) all[i].classList.toggle('active', all[i] === btn);
      titleEl.textContent = t(TAB_KEYS[tab]);
      setStatus('', false);
      loadTab();
    });

    loadTab();
  }

  function loadTab() {
    bodyEl.innerHTML = '<div class="empty">' + esc(t('common.loading')) + '</div>';
    if (state.tab === 'settings') loadSettings();
    else if (state.tab === 'tickets') loadTickets();
    else if (state.tab === 'invites') loadInvites();
    else if (state.tab === 'accounts') loadAccounts();
    else loadScores();
  }

  // ---------- shared builders ----------

  function field(id, label, control) {
    return '<div class="adm-field"><label for="' + id + '">' + label + '</label>' + control + '</div>';
  }

  function table(headers, rows) {
    return '<div class="adm-table-wrap"><table class="adm-table"><thead><tr>' +
      headers.map(function (h, i) {
        // The last column holds row actions: keep its header right-aligned with the buttons.
        return '<th' + (i === headers.length - 1 ? ' class="actions"' : '') + '>' + esc(h) + '</th>';
      }).join('') +
      '</tr></thead><tbody>' + rows + '</tbody></table></div>';
  }

  // ---------- settings tab ----------

  function loadSettings() {
    api('GET', '/settings').then(function (res) {
      var s = res.settings || {};
      bodyEl.innerHTML =
        '<div class="adm-h3">' + esc(t('adm.setGeneral')) + '</div>' +
        '<div class="adm-form">' +
          field('adm-reg-mode', esc(t('adm.setRegMode')),
            '<select id="adm-reg-mode">' +
              '<option value="open"' + (s.reg_mode === 'open' ? ' selected' : '') + '>' + esc(t('adm.setOpen')) + '</option>' +
              '<option value="invite"' + (s.reg_mode === 'invite' ? ' selected' : '') + '>' + esc(t('adm.setInvite')) + '</option>' +
            '</select>') +
          field('adm-grace', esc(t('adm.setGrace')),
            '<input id="adm-grace" type="number" min="1" max="365" value="' + esc(String(s.delete_grace_days)) + '">') +
          field('adm-rename-cooldown', esc(t('adm.setRenameCooldown')),
            '<input id="adm-rename-cooldown" type="number" min="0" max="365" value="' + esc(String(s.rename_cooldown_days)) + '">') +
          '<div class="adm-field full adm-check"><label><input type="checkbox" id="adm-tk-email"' + (s.ticket_email_enabled ? ' checked' : '') + '> ' + esc(t('adm.setEmail')) + '</label></div>' +
        '</div>' +
        '<div class="adm-h3">' + esc(t('adm.setSmtp')) + '</div>' +
        '<div class="adm-form">' +
          field('adm-smtp-host', esc(t('adm.setSmtpHost')),
            '<input id="adm-smtp-host" type="text" maxlength="200" value="' + esc(s.smtp_host || '') + '">') +
          field('adm-smtp-port', esc(t('adm.setSmtpPort')),
            '<input id="adm-smtp-port" type="number" min="1" max="65535" value="' + esc(String(s.smtp_port || 587)) + '">') +
          '<div class="adm-field full adm-check"><label><input type="checkbox" id="adm-smtp-secure"' + (s.smtp_secure ? ' checked' : '') + '> ' + esc(t('adm.setSmtpSecure')) + '</label></div>' +
          field('adm-smtp-user', esc(t('adm.setSmtpUser')),
            '<input id="adm-smtp-user" type="text" maxlength="200" value="' + esc(s.smtp_user || '') + '">') +
          field('adm-smtp-pass', esc(t('adm.setSmtpPass')) + (s.smtp_pass_set ? ' (' + esc(t('adm.setPassSet')) + ')' : ''),
            '<input id="adm-smtp-pass" type="password" maxlength="300" autocomplete="new-password">') +
          field('adm-smtp-from', esc(t('adm.setSmtpFrom')),
            '<input id="adm-smtp-from" type="email" maxlength="200" value="' + esc(s.smtp_from || '') + '">') +
        '</div>' +
        '<div class="adm-actions"><button class="btn primary" id="adm-save">' + esc(t('adm.setSave')) + '</button></div>';

      var saveBtn = bodyEl.querySelector('#adm-save');
      saveBtn.addEventListener('click', function () {
        var payload = {
          reg_mode: bodyEl.querySelector('#adm-reg-mode').value,
          delete_grace_days: bodyEl.querySelector('#adm-grace').value,
          rename_cooldown_days: bodyEl.querySelector('#adm-rename-cooldown').value,
          ticket_email_enabled: bodyEl.querySelector('#adm-tk-email').checked,
          smtp_host: (bodyEl.querySelector('#adm-smtp-host').value || '').trim(),
          smtp_port: bodyEl.querySelector('#adm-smtp-port').value,
          smtp_secure: bodyEl.querySelector('#adm-smtp-secure').checked,
          smtp_user: (bodyEl.querySelector('#adm-smtp-user').value || '').trim(),
          smtp_pass: bodyEl.querySelector('#adm-smtp-pass').value,
          smtp_from: (bodyEl.querySelector('#adm-smtp-from').value || '').trim(),
        };
        saveBtn.disabled = true;
        api('PUT', '/settings', payload).then(function () {
          loadSettings();
          setStatus(t('adm.setSaved'), true);
        }).catch(function (err) {
          saveBtn.disabled = false;
          setStatus(err && err.status === 400 ? t('adm.setInvalid') : errText(err), false);
        });
      });
    }).catch(fail);
  }

  // ---------- tickets tab (mail-style inbox: folders / message list / reading pane) ----------

  var tk = { folder: 'all', selected: null, tickets: [], drafts: {}, shell: null };

  function tkFiltered() {
    if (tk.folder === 'pending') return tk.tickets.filter(function (x) { return !x.reply; });
    if (tk.folder === 'replied') return tk.tickets.filter(function (x) { return !!x.reply; });
    return tk.tickets;
  }

  function tkCount(folder) {
    return tk.tickets.filter(function (x) {
      if (folder === 'pending') return !x.reply;
      if (folder === 'replied') return !!x.reply;
      return true;
    }).length;
  }

  function tkCurrent() {
    for (var i = 0; i < tk.tickets.length; i++) {
      if (tk.tickets[i].id === tk.selected) return tk.tickets[i];
    }
    return null;
  }

  function tkPreview(text) {
    return String(text || '').replace(/\s+/g, ' ').trim();
  }

  // Deleted accounts keep only their original uid (nicknames are released and can be reused);
  // existing accounts show the current nickname with the uid underneath; guests show their label.
  function tkSender(item) {
    if (item.uid && !item.name) return { name: item.uid, sub: '', mono: true };
    return { name: item.name || '', sub: item.uid || '', mono: false };
  }

  function tkInitial(name) {
    var s = String(name || '').trim();
    return s ? s.charAt(0).toUpperCase() : '?';
  }

  function tkShortDate(iso) {
    if (typeof iso !== 'string' || iso.length < 16) return '';
    var now = new Date();
    var today = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0') + '-' + String(now.getDate()).padStart(2, '0');
    return (iso.slice(0, 10) === today ? '' : iso.slice(5, 10) + ' ') + iso.slice(11, 16);
  }

  function tkFolderBtn(folder, labelKey) {
    return '<button class="tk-folder' + (tk.folder === folder ? ' active' : '') + '" type="button" data-tk-folder="' + folder + '">' +
      '<span>' + esc(t(labelKey)) + '</span><i>' + tkCount(folder) + '</i></button>';
  }

  function tkRenderFolders() {
    var el = tk.shell && tk.shell.querySelector('.tk-folders');
    if (!el) return;
    el.innerHTML =
      '<div class="tk-folders-title">' + esc(t('adm.tkInbox')) + '</div>' +
      tkFolderBtn('all', 'adm.tkAll') +
      tkFolderBtn('pending', 'adm.pendingTickets') +
      tkFolderBtn('replied', 'adm.repliedTickets');
  }

  function tkRenderList() {
    var el = tk.shell && tk.shell.querySelector('.tk-list');
    if (!el) return;
    var vis = tkFiltered();
    if (!vis.length) {
      el.innerHTML = '<div class="tk-list-empty">' + esc(t('adm.noTickets')) + '</div>';
      return;
    }
    el.innerHTML = vis.map(function (item) {
      var s = tkSender(item);
      var pending = !item.reply;
      return '<button class="tk-item' + (item.id === tk.selected ? ' selected' : '') + (pending ? ' pending' : '') + '" type="button" data-tk-id="' + esc(item.id) + '">' +
        '<span class="tk-item-top">' +
          '<b class="tk-item-name' + (s.mono ? ' mono' : '') + '">' + esc(s.name) + '</b>' +
          '<span class="tk-item-time">' + esc(tkShortDate(item.created_at)) + '</span>' +
        '</span>' +
        '<span class="tk-item-top2">' +
          '<span class="tk-item-sub">' + esc(tkPreview(item.message)) + '</span>' +
          (pending ? '<i class="tk-dot" title="' + esc(t('adm.pendingTickets')) + '"></i>' : '') +
        '</span>' +
      '</button>';
    }).join('');
  }

  function tkRenderRead() {
    var el = tk.shell && tk.shell.querySelector('.tk-read');
    if (!el) return;
    var item = tkCurrent();
    if (!item) {
      el.innerHTML = '<div class="tk-read-empty">' + esc(t('adm.tkPick')) + '</div>';
      return;
    }
    var s = tkSender(item);
    var adminName = (state.account && state.account.nickname) || t('adm.adminTag');
    var draft = Object.prototype.hasOwnProperty.call(tk.drafts, item.id) ? tk.drafts[item.id] : (item.reply || '');
    el.innerHTML =
      '<div class="tk-read-scroll">' +
        '<div class="tk-letter">' +
          '<div class="tk-letter-head">' +
            '<span class="tk-avatar' + (s.mono ? ' mono' : '') + '">' + esc(tkInitial(s.name)) + '</span>' +
            '<div class="tk-letter-who">' +
              '<div class="tk-letter-line"><b' + (s.mono ? ' class="mono"' : '') + '>' + esc(s.name) + '</b><span class="tk-role">' + esc(t('adm.tkPlayer')) + '</span></div>' +
              '<div class="tk-letter-meta">' + (s.sub ? '<span class="mono">' + esc(s.sub) + '</span> · ' : '') + esc(fmtDate(item.created_at)) + (item.email ? ' · ' + esc(item.email) : '') + '</div>' +
            '</div>' +
          '</div>' +
          '<div class="tk-letter-body">' + esc(item.message) + '</div>' +
        '</div>' +
        (item.reply
          ? '<div class="tk-letter tk-reply-letter">' +
              '<div class="tk-letter-head">' +
                '<span class="tk-avatar admin">' + esc(tkInitial(adminName)) + '</span>' +
                '<div class="tk-letter-who">' +
                  '<div class="tk-letter-line"><b>' + esc(adminName) + '</b><span class="tk-role">' + esc(t('adm.tkAdminReply')) + '</span></div>' +
                  '<div class="tk-letter-meta">' + esc(fmtDate(item.replied_at)) + '</div>' +
                '</div>' +
              '</div>' +
              '<div class="tk-letter-body">' + esc(item.reply) + '</div>' +
            '</div>'
          : '') +
      '</div>' +
      '<div class="tk-composer">' +
        '<textarea rows="3" maxlength="2000" data-tk-text="' + esc(item.id) + '" placeholder="' + esc(t('adm.replyPh')) + '">' + esc(draft) + '</textarea>' +
        '<div class="tk-composer-actions">' +
          '<button class="btn danger" type="button" data-tk-del="' + esc(item.id) + '">' + esc(t('adm.delete')) + '</button>' +
          '<button class="btn primary" type="button" data-tk-reply="' + esc(item.id) + '">' + esc(t('adm.replySend')) + '</button>' +
        '</div>' +
      '</div>';
  }

  function tkRenderAll() {
    tkRenderFolders();
    tkRenderList();
    tkRenderRead();
  }

  function tkEnsureSelection() {
    var vis = tkFiltered();
    for (var i = 0; i < vis.length; i++) {
      if (vis[i].id === tk.selected) return;
    }
    tk.selected = vis.length ? vis[0].id : null;
  }

  function tkFetch(selectId, folder) {
    return api('GET', '/tickets').then(function (res) {
      tk.tickets = res.tickets || [];
      if (folder) tk.folder = folder;
      if (selectId !== undefined) tk.selected = selectId;
      tkEnsureSelection();
      tkRenderAll();
    }).catch(fail);
  }

  function loadTickets() {
    bodyEl.innerHTML =
      '<div class="tk-app">' +
        '<aside class="tk-folders"></aside>' +
        '<section class="tk-list"></section>' +
        '<section class="tk-read"></section>' +
      '</div>';
    tk.shell = bodyEl.querySelector('.tk-app');
    tk.drafts = {};
    tk.folder = 'all';
    tk.selected = null;

    tk.shell.addEventListener('click', function (e) {
      var fb = e.target.closest('[data-tk-folder]');
      if (fb) {
        var folder = fb.getAttribute('data-tk-folder');
        if (folder === tk.folder) return;
        tk.folder = folder;
        tk.selected = null;
        tkEnsureSelection();
        tkRenderAll();
        return;
      }
      var it = e.target.closest('[data-tk-id]');
      if (it) {
        var id = it.getAttribute('data-tk-id');
        if (id !== tk.selected) {
          tk.selected = id;
          tkRenderList();
          tkRenderRead();
        }
        return;
      }
      var send = e.target.closest('[data-tk-reply]');
      if (send) {
        var sid = send.getAttribute('data-tk-reply');
        var area = tk.shell.querySelector('[data-tk-text="' + sid + '"]');
        send.disabled = true;
        api('POST', '/tickets/reply', { id: sid, reply: area ? area.value : '' }).then(function (r) {
          delete tk.drafts[sid];
          setStatus(r.mailError ? t('adm.mailFailed') : t('adm.replyOk'), !r.mailError);
          // After sending, follow the ticket into the replied folder (like a mail client's Sent).
          tkFetch(sid, 'replied');
        }).catch(function (err) {
          send.disabled = false;
          setStatus(errText(err), false);
        });
        return;
      }
      var del = e.target.closest('[data-tk-del]');
      if (del) {
        if (!armButton(del, t('adm.confirmPurge'))) return;
        var did = del.getAttribute('data-tk-del');
        del.disabled = true;
        api('POST', '/tickets/delete', { id: did }).then(function () {
          delete tk.drafts[did];
          if (tk.selected === did) tk.selected = null;
          tkFetch();
        }).catch(function (err) {
          del.disabled = false;
          setStatus(errText(err), false);
        });
      }
    });

    tk.shell.addEventListener('input', function (e) {
      var area = e.target.closest('[data-tk-text]');
      if (!area) return;
      tk.drafts[area.getAttribute('data-tk-text')] = area.value;
    });

    tkRenderAll();
    tkFetch();
  }

  // ---------- invites tab ----------

  function loadInvites() {
    api('GET', '/invites').then(function (res) {
      var list = res.invites || [];
      var rows = list.map(function (inv) {
        var used = inv.usedBy !== null && inv.usedBy !== undefined;
        return '<tr>' +
          '<td><span class="mono">' + esc(inv.code) + '</span></td>' +
          '<td>' + (used ? '<span class="badge ok">' + esc(t('adm.used')) + '</span>' : '<span class="dim">' + esc(t('adm.unused')) + '</span>') + '</td>' +
          '<td class="dim">' + esc(fmtDate(inv.createdAt)) + '</td>' +
          '<td class="actions"><button class="btn" data-copy="' + esc(inv.code) + '">' + esc(t('pf.copy')) + '</button></td>' +
        '</tr>';
      }).join('');
      bodyEl.innerHTML =
        '<div class="adm-toolbar"><button class="btn primary" id="adm-issue">' + esc(t('adm.issue')) + '</button></div>' +
        (list.length
          ? table([t('adm.colCode'), t('adm.colStatus'), t('adm.colCreated'), t('adm.colActions')], rows)
          : '<div class="empty">' + esc(t('adm.noInvites')) + '</div>');

      var issueBtn = bodyEl.querySelector('#adm-issue');
      issueBtn.addEventListener('click', function () {
        issueBtn.disabled = true;
        api('POST', '/invites').then(function () {
          loadInvites();
        }).catch(function (err) {
          issueBtn.disabled = false;
          setStatus(errText(err), false);
        });
      });
      var copies = bodyEl.querySelectorAll('[data-copy]');
      for (var i = 0; i < copies.length; i++) {
        copies[i].addEventListener('click', function (e) {
          copyText(e.currentTarget.getAttribute('data-copy'), e.currentTarget);
        });
      }
    }).catch(fail);
  }

  // ---------- accounts tab ----------

  function closeAccountModal() {
    var old = document.getElementById('adm-modal');
    if (old) old.remove();
  }

  /** Strong 16-character password generated locally with WebCrypto (no cleartext leaves the browser until save). */
  function generatePassword() {
    var alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%&*-_';
    var out = '';
    var buf = new Uint32Array(16);
    if (window.crypto && window.crypto.getRandomValues) {
      window.crypto.getRandomValues(buf);
      for (var i = 0; i < buf.length; i++) out += alphabet[buf[i] % alphabet.length];
    } else {
      for (var j = 0; j < 16; j++) out += alphabet[Math.floor(Math.random() * alphabet.length)];
    }
    return out;
  }

  /** Show the generated/reset password once so the admin can pass it to the player. */
  function showGeneratedPassword(name, password) {
    closeAccountModal();
    var bd = document.createElement('div');
    bd.className = 'adm-modal-backdrop';
    bd.id = 'adm-modal';
    bd.innerHTML =
      '<div class="adm-modal" role="dialog" aria-modal="true">' +
        '<h3>' + esc(t('adm.edPwDone', { name: name })) + '</h3>' +
        '<div class="adm-pw-reveal"><code id="adm-pw-val">' + esc(password) + '</code>' +
          '<button class="btn" id="adm-pw-copy" type="button">' + esc(t('tk.copy')) + '</button></div>' +
        '<div class="adm-note">' + esc(t('adm.pwOnce')) + '</div>' +
        '<div class="adm-actions"><button class="btn primary" id="adm-pw-close" type="button">' + esc(t('common.back')) + '</button></div>' +
      '</div>';
    document.body.appendChild(bd);
    bd.querySelector('#adm-pw-close').addEventListener('click', closeAccountModal);
    bd.querySelector('#adm-pw-copy').addEventListener('click', function () {
      copyText(password, bd.querySelector('#adm-pw-copy'));
    });
  }

  /** Edit dialog: account fields, role & permissions and ownership transfer for one account. */
  function openEditAccount(acc) {
    closeAccountModal();
    var viewerOwner = isOwner();
    var canAccounts = hasPerm('accounts');
    var canAdmins = hasPerm('admins');
    var isSelf = !!(state.account && acc.uid === state.account.uid);
    var isOwnerRow = acc.role === 'owner';
    var locked = !!acc.lockedAt;
    var pending = acc.purgeAt !== null && acc.purgeAt !== undefined;
    // Co-admins with only the `admins` permission can still open this dialog to manage roles.
    var showFields = canAccounts;
    var showRole = canAdmins && !isOwnerRow && !isSelf;
    var showTransfer = viewerOwner && !isSelf && !isOwnerRow;

    var fieldsHtml = '';
    if (showFields) {
      fieldsHtml =
        field('adm-ed-user', esc(t('pf.usernameLabel')),
          '<input id="adm-ed-user" type="text" maxlength="20" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="' + esc(t('pf.usernamePh')) + '" value="' + esc(acc.username || '') + '">') +
        field('adm-ed-nick', esc(t('pf.nick')),
          '<input id="adm-ed-nick" type="text" maxlength="20" autocomplete="off" value="' + esc(acc.nickname) + '">') +
        field('adm-ed-email', esc(t('pf.emailLabel')),
          '<input id="adm-ed-email" type="email" maxlength="254" autocomplete="off" placeholder="' + esc(t('pf.emailPh')) + '" value="' + esc(acc.email || '') + '">') +
        field('adm-ed-pw', esc(t('pf.newPassword')),
          '<div class="adm-pw-row">' +
            '<input id="adm-ed-pw" type="password" maxlength="128" autocomplete="new-password" placeholder="' + esc(t('adm.edPwPh')) + '">' +
            '<button class="btn adm-icon-btn" id="adm-ed-gen" type="button" title="' + esc(t('adm.genPw')) + '" aria-label="' + esc(t('adm.genPw')) + '">' +
              '<svg class="adm-ico" viewBox="0 0 16 16" width="15" height="15" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' +
                '<circle cx="5" cy="11" r="2.6"/><path d="M6.9 9.1L13.5 2.5M11 5l2 2M13 3l1.4 1.4"/>' +
              '</svg>' +
            '</button>' +
          '</div>');
    }

    var roleHtml = '';
    if (showRole) {
      var currentRole = acc.role === 'admin' ? 'admin' : 'player';
      var selectedPerms = acc.permissions || [];
      var permHtml = ALL_PERMS.map(function (perm) {
        var allowed = viewerOwner || hasPerm(perm);
        var checked = allowed && selectedPerms.indexOf(perm) !== -1;
        return '<label class="adm-perm">' +
          '<input type="checkbox" data-perm="' + esc(perm) + '"' + (checked ? ' checked' : '') + (allowed ? '' : ' disabled') + '>' +
          '<span>' + esc(t(PERM_KEYS[perm])) + '</span></label>';
      }).join('');
      roleHtml =
        '<div class="adm-field full adm-role-section" id="adm-ed-role-box">' +
          '<label>' + esc(t('adm.permTitle')) + '</label>' +
          '<div class="adm-role-opts">' +
            '<label><input type="radio" name="adm-ed-role-opt" value="player"' + (currentRole === 'player' ? ' checked' : '') + '> ' + esc(t('adm.permPlayer')) + '</label>' +
            '<label><input type="radio" name="adm-ed-role-opt" value="admin"' + (currentRole === 'admin' ? ' checked' : '') + '> ' + esc(t('adm.permAdmin')) + '</label>' +
          '</div>' +
          '<div class="adm-perm-list" id="adm-perm-box">' + permHtml + '</div>' +
        '</div>';
    }

    var transferBtnHtml = '';
    if (showTransfer) {
      var transferBlocked = locked || pending;
      transferBtnHtml =
        '<button class="btn danger adm-transfer-btn" id="adm-ed-transfer" type="button"' +
          (transferBlocked ? ' disabled title="' + esc(t('adm.errTargetUnavailable')) + '"' : '') + '>' +
          esc(t('adm.transfer')) +
        '</button>';
    }

    var bd = document.createElement('div');
    bd.className = 'adm-modal-backdrop';
    bd.id = 'adm-modal';
    bd.innerHTML =
      '<div class="adm-modal" role="dialog" aria-modal="true">' +
        '<h3>' + esc(t('adm.editTitle')) + ' · ' + esc(acc.nickname) + '</h3>' +
        '<div class="status err" id="adm-ed-err" hidden></div>' +
        '<div class="adm-form">' + fieldsHtml + roleHtml + '</div>' +
        (showRole && !viewerOwner ? '<div class="adm-note">' + esc(t('adm.permGrantNote')) + '</div>' : '') +
        (showFields ? '<div class="adm-note">' + esc(t('adm.edPwHint')) + '</div>' : '') +
        '<div class="adm-actions">' + transferBtnHtml +
          '<button class="btn" id="adm-ed-cancel" type="button">' + esc(t('common.cancel')) + '</button>' +
          '<button class="btn primary" id="adm-ed-save" type="button">' + esc(t('adm.edSave')) + '</button>' +
        '</div>' +
      '</div>';
    document.body.appendChild(bd);

    var errEl = bd.querySelector('#adm-ed-err');
    var showModalErr = function (msg) {
      errEl.textContent = msg;
      errEl.hidden = false;
    };
    bd.addEventListener('click', function (e) {
      if (e.target === bd) closeAccountModal();
    });

    var userInput = bd.querySelector('#adm-ed-user');
    var nickInput = bd.querySelector('#adm-ed-nick');
    var emailInput = bd.querySelector('#adm-ed-email');
    var pwInput = bd.querySelector('#adm-ed-pw');
    if (showFields) {
      bd.querySelector('#adm-ed-gen').addEventListener('click', function () {
        pwInput.value = generatePassword();
        pwInput.type = 'text';
        pwInput.focus();
        pwInput.select();
      });
    }
    bd.querySelector('#adm-ed-cancel').addEventListener('click', closeAccountModal);

    if (showRole) {
      var permBox = bd.querySelector('#adm-perm-box');
      var syncPerms = function () {
        permBox.hidden = bd.querySelector('input[name="adm-ed-role-opt"]:checked').value !== 'admin';
      };
      var radios = bd.querySelectorAll('input[name="adm-ed-role-opt"]');
      for (var r = 0; r < radios.length; r++) radios[r].addEventListener('change', syncPerms);
      syncPerms();
    }

    var transferBtn = bd.querySelector('#adm-ed-transfer');
    if (transferBtn) {
      transferBtn.addEventListener('click', function () {
        if (!armButton(transferBtn, t('adm.confirmTransfer'))) return;
        transferBtn.disabled = true;
        api('POST', '/accounts/transfer-owner', { uid: acc.uid }).then(function () {
          closeAccountModal();
          // This account is a regular player now: re-boot so the panel reflects the new role.
          boot();
        }).catch(function (err) {
          transferBtn.disabled = false;
          transferBtn.removeAttribute('data-armed');
          transferBtn.classList.remove('armed');
          transferBtn.textContent = t('adm.transfer');
          if (err && err.status === 401) { closeAccountModal(); renderNeedLogin(); return; }
          if (err && err.status === 403) { closeAccountModal(); boot(); return; }
          showModalErr(accountErrText(err));
        });
      });
    }

    var saveBtn = bd.querySelector('#adm-ed-save');
    saveBtn.addEventListener('click', function () {
      errEl.hidden = true;
      var payload = { uid: acc.uid };
      var pw = '';
      if (showFields) {
        var uname = (userInput.value || '').trim();
        var nick = (nickInput.value || '').trim();
        var email = (emailInput.value || '').trim();
        pw = pwInput.value || '';
        if (uname !== (acc.username || '')) payload.username = uname;
        if (nick !== acc.nickname) payload.nickname = nick;
        if (email !== (acc.email || '')) payload.email = email;
        if (pw !== '') payload.password = pw;
      }
      var hasFieldChanges = 'username' in payload || 'nickname' in payload || 'email' in payload || 'password' in payload;

      var rolePayload = null;
      if (showRole) {
        var role = bd.querySelector('input[name="adm-ed-role-opt"]:checked').value;
        var perms = [];
        if (role === 'admin') {
          var permBoxes = bd.querySelectorAll('#adm-perm-box input[data-perm]');
          for (var b = 0; b < permBoxes.length; b++) {
            if (permBoxes[b].checked) perms.push(permBoxes[b].getAttribute('data-perm'));
          }
        }
        var curRole = acc.role === 'admin' ? 'admin' : 'player';
        var curPerms = (acc.permissions || []).slice().sort();
        perms.sort();
        var permsChanged = role === 'admin' && perms.join(',') !== curPerms.join(',');
        if (role !== curRole || permsChanged) {
          rolePayload = { uid: acc.uid, role: role, permissions: perms };
        }
      }

      if (!hasFieldChanges && !rolePayload) {
        closeAccountModal();
        return;
      }
      saveBtn.disabled = true;
      var chain = Promise.resolve();
      if (hasFieldChanges) chain = chain.then(function () { return api('POST', '/accounts/update', payload); });
      if (rolePayload) chain = chain.then(function () { return api('POST', '/accounts/role', rolePayload); });
      chain.then(function () {
        closeAccountModal();
        if (hasFieldChanges && isSelf && pw !== '') {
          // Resetting the own password dropped every session of this account, including this one.
          state.account = null;
          renderNeedLogin();
          return;
        }
        if (hasFieldChanges && isSelf && payload.nickname) {
          state.account.nickname = payload.nickname;
          setHeader();
        }
        if (hasFieldChanges && isSelf && payload.username) {
          state.account.username = payload.username;
        }
        loadAccounts();
        if (rolePayload && !hasFieldChanges) setStatus(t('adm.permSaved'), true);
        else setStatus(t('adm.edSaved'), true);
        if (pw !== '') showGeneratedPassword(payload.nickname || acc.nickname, pw);
      }).catch(function (err) {
        saveBtn.disabled = false;
        if (err && err.status === 401) { closeAccountModal(); renderNeedLogin(); return; }
        if (err && err.status === 403 && err.message !== 'forbidden') { closeAccountModal(); boot(); return; }
        showModalErr(accountErrText(err));
      });
    });
    if (nickInput) nickInput.focus();
    else {
      var firstRadio = bd.querySelector('input[name="adm-ed-role-opt"]:checked');
      if (firstRadio) firstRadio.focus();
    }
  }

  function loadAccounts() {
    api('GET', '/accounts').then(function (res) {
      var list = res.accounts || [];
      var canAccounts = hasPerm('accounts');
      var canAdmins = hasPerm('admins');
      var rows = list.map(function (acc) {
        var pending = acc.purgeAt !== null && acc.purgeAt !== undefined;
        var locked = !!acc.lockedAt;
        var isSelf = state.account && acc.uid === state.account.uid;
        var isOwnerRow = acc.role === 'owner';
        var statuses = '';
        if (pending) statuses += '<span class="badge">' + esc(t('adm.pendingDelete').replace('{d}', String(daysUntil(acc.purgeAt)))) + '</span>';
        if (locked) statuses += (statuses ? ' ' : '') + '<span class="badge locked">' + esc(t('adm.locked')) + '</span>';
        var badge = isOwnerRow
          ? ' <span class="badge owner">' + esc(t('adm.ownerTag')) + '</span>'
          : (acc.role === 'admin' ? ' <span class="badge admin">' + esc(t('adm.adminTag')) + '</span>' : '');
        // Row-action guards: missing `accounts` permission disables the whole account-management group;
        // co-admins can never touch the owner row; self-lock / self-delete mirror the server guards.
        var ownerBlocked = isOwnerRow && !isOwner();
        var noAccounts = !canAccounts;
        // Role/permission management now lives inside the edit dialog, so a co-admin with only
        // the `admins` permission may open the dialog for other non-owner accounts.
        var canEditTarget = canAccounts || (canAdmins && !isSelf && !isOwnerRow);
        var editDisabled = ownerBlocked || !canEditTarget;
        var lockDisabled = noAccounts || ownerBlocked || (isSelf && !locked);
        var purgeDisabled = noAccounts || ownerBlocked || isSelf;
        var editTitle = ownerBlocked ? t('adm.cannotTouchOwner') : (!canEditTarget ? t('adm.noPermBtn') : '');
        var lockTitle = noAccounts ? t('adm.noPermBtn')
          : (ownerBlocked ? t('adm.cannotTouchOwner') : ((isSelf && !locked) ? t('adm.cannotLockSelf') : ''));
        var purgeTitle = noAccounts ? t('adm.noPermBtn')
          : (ownerBlocked ? t('adm.cannotTouchOwner') : (isSelf ? t('adm.cannotDeleteSelf') : ''));
        var dis = function (disabled, title) {
          return (disabled ? ' disabled' : '') + (title ? ' title="' + esc(title) + '"' : '');
        };
        return '<tr>' +
          '<td><span class="adm-nick">' + esc(acc.nickname) + '</span>' + badge + '</td>' +
          '<td><span class="mono">' + esc(acc.username || '—') + '</span></td>' +
          '<td><span class="mono">' + esc(acc.uid) + '</span></td>' +
          '<td class="dim">' + esc(acc.email || '—') + '</td>' +
          '<td>' + (statuses || '<span class="dim">—</span>') + '</td>' +
          '<td class="dim">' + esc(fmtDate(acc.createdAt)) + '</td>' +
          '<td class="actions">' +
            '<button class="btn" data-edit="' + esc(acc.uid) + '"' + dis(editDisabled, editTitle) + '>' + esc(t('adm.edit')) + '</button>' +
            '<button class="btn" data-lock="' + esc(acc.uid) + '" data-locked="' + (locked ? '1' : '0') + '"' + dis(lockDisabled, lockTitle) + '>' +
              esc(locked ? t('adm.unlock') : t('adm.lock')) + '</button>' +
            (pending ? '<button class="btn" data-cancel="' + esc(acc.uid) + '"' + dis(noAccounts || ownerBlocked, editTitle) + '>' + esc(t('adm.cancelDelete')) + '</button>' : '') +
            '<button class="btn danger" data-purge="' + esc(acc.uid) + '"' + dis(purgeDisabled, purgeTitle) + '>' + esc(t('adm.purge')) + '</button>' +
          '</td>' +
        '</tr>';
      }).join('');
      bodyEl.innerHTML = list.length
        ? table([t('adm.colAccount'), t('pf.usernameLabel'), t('adm.colUid'), t('adm.colEmail'), t('adm.colStatus'), t('adm.colCreated'), t('adm.colActions')], rows)
        : '<div class="empty">' + esc(t('adm.noAccounts')) + '</div>';

      var edits = bodyEl.querySelectorAll('[data-edit]');
      for (var e = 0; e < edits.length; e++) {
        edits[e].addEventListener('click', function (ev) {
          var uid = ev.currentTarget.getAttribute('data-edit');
          var acc = list.filter(function (a) { return a.uid === uid; })[0];
          if (acc) openEditAccount(acc);
        });
      }
      var locks = bodyEl.querySelectorAll('[data-lock]');
      for (var k = 0; k < locks.length; k++) {
        locks[k].addEventListener('click', function (ev) {
          var btn = ev.currentTarget;
          var uid = btn.getAttribute('data-lock');
          var wasLocked = btn.getAttribute('data-locked') === '1';
          if (!wasLocked && !armButton(btn, t('adm.confirmLock'))) return;
          btn.disabled = true;
          api('POST', '/accounts/lock', { uid: uid, locked: !wasLocked }).then(function () {
            loadAccounts();
            setStatus(t(wasLocked ? 'adm.unlockDone' : 'adm.lockDone'), true);
          }).catch(function (err) {
            btn.disabled = false;
            setStatus(accountErrText(err), false);
          });
        });
      }
      var cancels = bodyEl.querySelectorAll('[data-cancel]');
      for (var i = 0; i < cancels.length; i++) {
        cancels[i].addEventListener('click', function (e) {
          var btn = e.currentTarget;
          btn.disabled = true;
          api('POST', '/accounts/cancel-delete', { uid: btn.getAttribute('data-cancel') }).then(function () {
            loadAccounts();
          }).catch(function (err) {
            btn.disabled = false;
            setStatus(errText(err), false);
          });
        });
      }
      var purges = bodyEl.querySelectorAll('[data-purge]');
      for (var j = 0; j < purges.length; j++) {
        purges[j].addEventListener('click', function (e) {
          var btn = e.currentTarget;
          if (!armButton(btn, t('adm.confirmPurge'))) return;
          btn.disabled = true;
          api('POST', '/accounts/purge', { uid: btn.getAttribute('data-purge') }).then(function () {
            loadAccounts();
          }).catch(function (err) {
            btn.disabled = false;
            setStatus(errText(err), false);
          });
        });
      }
    }).catch(fail);
  }

  // ---------- scores tab ----------

  function loadScores() {
    api('GET', '/scores').then(function (res) {
      var runs = res.runs || [];
      var progress = res.progress || [];

      var runRows = runs.map(function (r) {
        return '<tr>' +
          '<td><span class="adm-nick">' + esc(r.nickname || r.uid.slice(0, 8)) + '</span></td>' +
          '<td class="score">' + esc(String(r.score)) + '</td>' +
          '<td>' + esc(String(r.ante)) + '</td>' +
          '<td>P' + esc(String(r.slot)) + (r.profileName && r.profileName !== 'P' + r.slot ? ' <span class="dim">' + esc(r.profileName) + '</span>' : '') + '</td>' +
          '<td class="dim">' + esc(fmtDate(r.updatedAt)) + '</td>' +
          '<td class="actions"><button class="btn danger" data-del-runs="' + esc(r.uid) + '" data-slot="' + esc(String(r.slot)) + '">' + esc(t('adm.delete')) + '</button></td>' +
        '</tr>';
      }).join('');

      var progressRows = progress.map(function (r) {
        return '<tr>' +
          '<td><span class="adm-nick">' + esc(r.nickname || r.uid.slice(0, 8)) + '</span>' +
          (r.suspicious ? ' <span class="adm-warn" title="' + esc(t('adm.suspicious')) + '">&#9888;</span>' : '') + '</td>' +
          '<td>P' + esc(String(r.slot)) + '</td>' +
          '<td class="dim">' + esc(fmtDate(r.updatedAt)) + '</td>' +
          '<td class="actions"><button class="btn danger" data-del-progress="' + esc(r.uid) + '" data-slot="' + esc(String(r.slot)) + '">' + esc(t('adm.delete')) + '</button></td>' +
        '</tr>';
      }).join('');

      bodyEl.innerHTML =
        '<div class="adm-h3">' + esc(t('adm.sectionRuns')) + '</div>' +
        (runs.length
          ? table([t('adm.colPlayer'), t('adm.colScore'), t('adm.colAnte'), t('adm.colSlot'), t('adm.colTime'), t('adm.colActions')], runRows)
          : '<div class="adm-empty">' + esc(t('adm.noScores')) + '</div>') +
        '<div class="adm-h3">' + esc(t('adm.sectionProgress')) + '</div>' +
        (progress.length
          ? table([t('adm.colPlayer'), t('adm.colSlot'), t('adm.colTime'), t('adm.colActions')], progressRows)
          : '<div class="adm-empty">' + esc(t('adm.noScores')) + '</div>');

      function bindDelete(selector, attr, kind) {
        var btns = bodyEl.querySelectorAll(selector);
        for (var i = 0; i < btns.length; i++) {
          btns[i].addEventListener('click', function (e) {
            var btn = e.currentTarget;
            if (!armButton(btn, t('adm.confirmPurge'))) return;
            btn.disabled = true;
            api('POST', '/scores/delete', {
              kind: kind,
              uid: btn.getAttribute(attr),
              slot: Number(btn.getAttribute('data-slot')),
            }).then(function () {
              loadScores();
            }).catch(function (err) {
              btn.disabled = false;
              setStatus(errText(err), false);
            });
          });
        }
      }
      bindDelete('[data-del-runs]', 'data-del-runs', 'runs');
      bindDelete('[data-del-progress]', 'data-del-progress', 'progress');
    }).catch(fail);
  }

  // ---------- boot ----------

  function boot() {
    setHeader();
    root.innerHTML = '<div class="panel"><div class="empty">' + esc(t('common.loading')) + '</div></div>';
    fetch(SESSION_API, { cache: 'no-store', credentials: 'same-origin' })
      .then(function (r) {
        return r.json().catch(function () { return null; }).then(function (res) {
          return { ok: r.ok, res: res };
        });
      })
      .then(function (x) {
        var acc = x.ok && x.res && x.res.ok === true ? x.res.account : null;
        state.account = acc;
        setHeader();
        if (acc && acc.is_admin) renderPanel();
        else if (acc) renderNotAdmin();
        else renderNeedLogin();
      })
      .catch(renderLoadFail);
  }

  boot();
})();
