/*
 * admin.js — server admin panel popup (admin-account deployments only).
 * Opened from the About popup; the entry is shown when the current session belongs to an admin
 * (the first registered account). Auth is the regular account session: anonymous → "log in with
 * the admin account", non-admin → "not an admin". Views: notice screens → tabs (invites /
 * accounts / scores). Nothing sensitive is rendered — no identity material, only nicknames, uids
 * and board rows.
 */
import { t, esc, uiRoot, record } from './core.js';
import { LB_LOCAL_BASE } from './player.js';
import { openProfile } from './account.js';

const API = LB_LOCAL_BASE + '/api/local/admin';
const SESSION_API = LB_LOCAL_BASE + '/api/local/session';

// ---------- helpers (mirrors account.js) ----------

function jsonRequest(method, path, body) {
  return fetch(API + path, {
    method: method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  }).then(async function (r) {
    var res = null;
    try { res = await r.json(); } catch (e) { }
    if (!r.ok || !res || res.ok !== true) {
      var err = new Error(res && res.error ? res.error : 'HTTP ' + r.status);
      err.code = res && res.error ? res.error : String(r.status);
      err.status = r.status;
      throw err;
    }
    return res;
  });
}

function copyText(text, btn) {
  var done = function () {
    if (!btn) return;
    btn.textContent = t('adm.copied');
    setTimeout(function () { btn.textContent = t('pf.copy'); }, 1600);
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

function fmtDate(iso) {
  return typeof iso === 'string' && iso.length >= 16 ? iso.replace('T', ' ').slice(0, 16) : '—';
}

function daysUntil(iso) {
  var ms = Date.parse(iso) - Date.now();
  return Math.max(0, Math.ceil(ms / 86400000));
}

function showErr(panel, message) {
  showStatus(panel, message, false);
}

function showStatus(panel, message, ok) {
  if (!panel) return;
  var el = panel.querySelector('.adm-err');
  if (el) {
    el.textContent = message;
    el.hidden = !message;
    el.className = 'adm-err' + (ok ? ' adm-ok' : '');
  }
  if (!ok && message) record('error', ['admin:', message]);
}

function errText(err) {
  if (err && err.status === 403) return t('adm.notAdmin');
  if (err && err.status === 401) return t('adm.lead');
  return t('adm.errGeneric');
}

// ---------- popup scaffold ----------

function ensureBackdrop() {
  var bd = document.getElementById('admin-backdrop');
  if (!bd) {
    bd = document.createElement('div');
    bd.id = 'admin-backdrop';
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
  bd.innerHTML = '<div class="lb-frame"><div class="lb-panel adm-panel">' + html + '</div></div>';
  bd.classList.add('show');
  return bd.querySelector('.adm-panel');
}

// ---------- views ----------

export function hideAdmin() {
  var bd = document.getElementById('admin-backdrop');
  if (bd) bd.classList.remove('show');
}

export function openAdmin() {
  frame('<div class="pf-lead">' + esc(t('common.loading')) + '</div>');
  // Session probe against the regular account API: is_admin picks the view.
  fetch(SESSION_API, { cache: 'no-cache' }).then(async function (r) {
    var res = null;
    try { res = await r.json(); } catch (e) { }
    var acc = res && res.ok === true ? res.account : null;
    if (acc && acc.is_admin) renderPanel();
    else if (acc) renderNotAdmin();
    else renderNeedLogin();
  }).catch(function () {
    renderDisabled();
  });
}

function renderDisabled() {
  frame(
    '<div class="lb-ptitle">' + esc(t('adm.title')) + '</div>' +
    '<div class="pf-lead">' + esc(t('adm.disabled')) + '</div>'
  );
}

function renderNeedLogin() {
  var panel = frame(
    '<div class="lb-ptitle">' + esc(t('adm.title')) + '</div>' +
    '<div class="pf-lead">' + esc(t('adm.lead')) + '</div>' +
    '<div class="pf-btns"><button class="pf-btn pf-primary" id="adm-login">' + esc(t('adm.openProfile')) + '</button></div>'
  );
  panel.querySelector('#adm-login').addEventListener('click', function () {
    hideAdmin();
    openProfile();
  });
}

function renderNotAdmin() {
  frame(
    '<div class="lb-ptitle">' + esc(t('adm.title')) + '</div>' +
    '<div class="pf-lead">' + esc(t('adm.notAdmin')) + '</div>'
  );
}

function renderPanel() {
  var panel = frame(
    '<div class="lb-ptitle">' + esc(t('adm.title')) + '</div>' +
    '<div id="adm-tabs">' +
      '<button class="lb-tab active" data-tab="settings">' + esc(t('adm.tabSettings')) + '</button>' +
      '<button class="lb-tab" data-tab="tickets">' + esc(t('adm.tabTickets')) + '</button>' +
      '<button class="lb-tab" data-tab="invites">' + esc(t('adm.tabInvites')) + '</button>' +
      '<button class="lb-tab" data-tab="accounts">' + esc(t('adm.tabAccounts')) + '</button>' +
      '<button class="lb-tab" data-tab="scores">' + esc(t('adm.tabScores')) + '</button>' +
    '</div>' +
    '<div class="adm-err" hidden></div>' +
    '<div id="adm-body"><div class="pf-lead">' + esc(t('common.loading')) + '</div></div>' +
    '<div class="pf-btns"><button class="pf-btn" id="adm-close">' + esc(t('common.back')) + '</button></div>'
  );

  var body = panel.querySelector('#adm-body');
  var active = 'settings';

  function load() {
    showStatus(panel, '', true);
    body.innerHTML = '<div class="pf-lead">' + esc(t('common.loading')) + '</div>';
    if (active === 'settings') loadSettings(body);
    else if (active === 'tickets') loadTickets(body);
    else if (active === 'invites') loadInvites(body);
    else if (active === 'accounts') loadAccounts(body);
    else loadScores(body);
  }

  var tabs = panel.querySelectorAll('#adm-tabs .lb-tab');
  for (var i = 0; i < tabs.length; i++) {
    tabs[i].addEventListener('click', function (e) {
      var btn = e.currentTarget;
      for (var j = 0; j < tabs.length; j++) tabs[j].classList.remove('active');
      btn.classList.add('active');
      active = btn.getAttribute('data-tab');
      load();
    });
  }

  panel.querySelector('#adm-close').addEventListener('click', hideAdmin);

  load();
}

// ---------- invites tab ----------

function loadInvites(body) {
  jsonRequest('GET', '/invites').then(function (res) {
    var rows = (res.invites || []).map(function (inv) {
      var used = inv.usedBy !== null && inv.usedBy !== undefined;
      return '<div class="adm-row">' +
        '<span class="adm-code">' + esc(inv.code) + '</span>' +
        '<button class="adm-mini" data-copy="' + esc(inv.code) + '">' + esc(t('pf.copy')) + '</button>' +
        '<span class="adm-meta">' + esc(used ? t('adm.used') : t('adm.unused')) + ' · ' + esc(fmtDate(inv.createdAt)) + '</span>' +
      '</div>';
    }).join('');
    body.innerHTML =
      '<div class="pf-btns"><button class="pf-btn pf-primary" id="adm-issue">' + esc(t('adm.issue')) + '</button></div>' +
      (rows || '<div class="pf-lead">' + esc(t('adm.noInvites')) + '</div>');

    body.querySelector('#adm-issue').addEventListener('click', function () {
      var refresh = loadParent(body);
      body.querySelector('#adm-issue').disabled = true;
      jsonRequest('POST', '/invites')
        .then(refresh)
        .catch(function (err) { showErr(panelOf(body), errText(err)); refresh(); });
    });
    var copies = body.querySelectorAll('[data-copy]');
    for (var i = 0; i < copies.length; i++) {
      copies[i].addEventListener('click', function (e) {
        copyText(e.currentTarget.getAttribute('data-copy'), e.currentTarget);
      });
    }
  }).catch(function (err) {
    body.innerHTML = '';
    showErr(panelOf(body), errText(err));
  });
}

// ---------- accounts tab ----------

/** Two-step destructive button: first click arms it, second click (within 4s) fires. */
function armButton(btn, label) {
  if (btn.getAttribute('data-armed') === '1') return true;
  btn.setAttribute('data-armed', '1');
  btn.classList.add('adm-armed');
  var original = btn.textContent;
  btn.textContent = label;
  setTimeout(function () {
    if (btn.isConnected) {
      btn.removeAttribute('data-armed');
      btn.classList.remove('adm-armed');
      btn.textContent = original;
    }
  }, 4000);
  return false;
}

function loadAccounts(body) {
  jsonRequest('GET', '/accounts').then(function (res) {
    var rows = (res.accounts || []).map(function (acc) {
      var pending = acc.purgeAt !== null && acc.purgeAt !== undefined;
      return '<div class="adm-row">' +
        '<span class="adm-nick">' + esc(acc.nickname) + (acc.isAdmin ? ' · ' + esc(t('adm.adminTag')) : '') + '</span>' +
        '<span class="adm-meta">' + esc(acc.uid.slice(0, 8)) + (acc.email ? ' · ' + esc(acc.email) : '') + '</span>' +
        (pending
          ? '<span class="adm-meta">' + esc(t('adm.pendingDelete').replace('{d}', String(daysUntil(acc.purgeAt)))) + '</span>' +
            '<button class="adm-mini" data-cancel="' + esc(acc.uid) + '">' + esc(t('adm.cancelDelete')) + '</button>'
          : '') +
        '<button class="adm-mini adm-danger" data-purge="' + esc(acc.uid) + '">' + esc(t('adm.purge')) + '</button>' +
      '</div>';
    }).join('');
    body.innerHTML = rows || '<div class="pf-lead">' + esc(t('adm.noAccounts')) + '</div>';

    function bind(selector, handler) {
      var btns = body.querySelectorAll(selector);
      for (var i = 0; i < btns.length; i++) btns[i].addEventListener('click', handler);
    }
    bind('[data-cancel]', function (e) {
      e.currentTarget.disabled = true;
      jsonRequest('POST', '/accounts/cancel-delete', { uid: e.currentTarget.getAttribute('data-cancel') })
        .then(loadParent(body))
        .catch(function (err) { showErr(panelOf(body), errText(err)); });
    });
    bind('[data-purge]', function (e) {
      var btn = e.currentTarget;
      if (!armButton(btn, t('adm.confirmPurge'))) return;
      jsonRequest('POST', '/accounts/purge', { uid: btn.getAttribute('data-purge') })
        .then(loadParent(body))
        .catch(function (err) { showErr(panelOf(body), errText(err)); loadParent(body)(); });
    });
  }).catch(function (err) {
    body.innerHTML = '';
    showErr(panelOf(body), errText(err));
  });
}

// ---------- scores tab ----------

/** One delete row; `target` is stamped onto the row and read back by the delete payload builder. */
function scoreRow(cell, target) {
  var attrs = ' data-kind="' + target.kind + '" data-source="' + target.source + '"';
  if (target.source === 'account') {
    attrs += ' data-uid="' + esc(target.uid) + '" data-slot="' + esc(String(target.slot)) + '"';
  } else {
    attrs += ' data-name="' + esc(target.name) + '"';
  }
  return '<div class="adm-row"' + attrs + '>' + cell +
    '<button class="adm-mini adm-danger" data-del="1">' + esc(t('adm.delete')) + '</button>' +
  '</div>';
}

function bindDeleteButtons(body) {
  var rows = body.querySelectorAll('[data-del]');
  for (var i = 0; i < rows.length; i++) {
    rows[i].addEventListener('click', function (e) {
      var btn = e.currentTarget;
      if (!armButton(btn, t('adm.confirmPurge'))) return;
      var row = btn.parentNode;
      var source = row.getAttribute('data-source');
      var payload = { kind: row.getAttribute('data-kind'), source: source };
      if (source === 'account') {
        payload.uid = row.getAttribute('data-uid');
        payload.slot = Number(row.getAttribute('data-slot'));
      } else {
        payload.name = row.getAttribute('data-name');
      }
      btn.disabled = true;
      jsonRequest('POST', '/scores/delete', payload)
        .then(loadParent(body))
        .catch(function (err) { showErr(panelOf(body), errText(err)); });
    });
  }
}

function loadScores(body) {
  jsonRequest('GET', '/scores').then(function (res) {
    var runsA = res.runs && res.runs.accounts ? res.runs.accounts : [];
    var runsG = res.runs && res.runs.guests ? res.runs.guests : [];
    var progA = res.progress && res.progress.accounts ? res.progress.accounts : [];
    var progG = res.progress && res.progress.guests ? res.progress.guests : [];

    function group(title, rows) {
      return '<div class="adm-group">' + esc(title) + '</div>' +
        (rows || '<div class="pf-lead">' + esc(t('adm.noScores')) + '</div>');
    }

    var html = '';
    html += group(t('adm.accountsRuns'), runsA.map(function (r) {
      return scoreRow(
        '<span class="adm-nick">' + esc(r.nickname || r.uid.slice(0, 8)) + '</span>' +
        '<span class="adm-meta">' + esc(String(r.score)) + ' · ' + esc(t('lb.subRuns')) + ' ' + esc(String(r.slot)) + ' · ' + esc(fmtDate(r.updatedAt)) + '</span>',
        { kind: 'runs', source: 'account', uid: r.uid, slot: r.slot },
      );
    }).join(''));
    html += group(t('adm.guestRuns'), runsG.map(function (r) {
      return scoreRow(
        '<span class="adm-nick">' + esc(r.name) + '</span>' +
        '<span class="adm-meta">' + esc(String(r.score)) + ' · ' + esc(String(r.slot)) + ' · ' + esc(fmtDate(r.updatedAt)) + '</span>',
        { kind: 'runs', source: 'guest', name: r.name },
      );
    }).join(''));
    html += group(t('adm.accountsProgress'), progA.map(function (r) {
      return scoreRow(
        '<span class="adm-nick">' + esc(r.nickname || r.uid.slice(0, 8)) + '</span>' +
        '<span class="adm-meta">' + esc(t('lb.subCareer')) + ' ' + esc(String(r.slot)) + ' · ' + esc(fmtDate(r.updatedAt)) + '</span>',
        { kind: 'progress', source: 'account', uid: r.uid, slot: r.slot },
      );
    }).join(''));
    html += group(t('adm.guestProgress'), progG.map(function (r) {
      return scoreRow(
        '<span class="adm-nick">' + esc(r.name) + '</span>' +
        '<span class="adm-meta">' + esc(fmtDate(r.updatedAt)) + '</span>',
        { kind: 'progress', source: 'guest', name: r.name },
      );
    }).join(''));

    body.innerHTML = html;
    bindDeleteButtons(body);
  }).catch(function (err) {
    body.innerHTML = '';
    showErr(panelOf(body), errText(err));
  });
}

// ---------- settings tab (all values live in the database) ----------

function loadSettings(body) {
  jsonRequest('GET', '/settings').then(function (res) {
    var s = res.settings || {};
    body.innerHTML =
      '<div class="adm-group">' + esc(t('adm.setGeneral')) + '</div>' +
      '<div class="adm-field"><label for="adm-reg-mode">' + esc(t('adm.setRegMode')) + '</label>' +
        '<select class="pf-input" id="adm-reg-mode">' +
          '<option value="open"' + (s.reg_mode === 'open' ? ' selected' : '') + '>' + esc(t('adm.setOpen')) + '</option>' +
          '<option value="invite"' + (s.reg_mode === 'invite' ? ' selected' : '') + '>' + esc(t('adm.setInvite')) + '</option>' +
        '</select></div>' +
      '<div class="adm-field"><label for="adm-grace">' + esc(t('adm.setGrace')) + '</label>' +
        '<input class="pf-input" id="adm-grace" type="number" min="1" max="365" value="' + esc(String(s.delete_grace_days)) + '"></div>' +
      '<div class="adm-field"><label><input type="checkbox" id="adm-tk-email"' + (s.ticket_email_enabled ? ' checked' : '') + '> ' + esc(t('adm.setEmail')) + '</label></div>' +
      '<div class="adm-group">' + esc(t('adm.setSmtp')) + '</div>' +
      '<div class="adm-field"><label for="adm-smtp-host">' + esc(t('adm.setSmtpHost')) + '</label>' +
        '<input class="pf-input" id="adm-smtp-host" type="text" maxlength="200" value="' + esc(s.smtp_host || '') + '"></div>' +
      '<div class="adm-field"><label for="adm-smtp-port">' + esc(t('adm.setSmtpPort')) + '</label>' +
        '<input class="pf-input" id="adm-smtp-port" type="number" min="1" max="65535" value="' + esc(String(s.smtp_port || 587)) + '"></div>' +
      '<div class="adm-field"><label><input type="checkbox" id="adm-smtp-secure"' + (s.smtp_secure ? ' checked' : '') + '> ' + esc(t('adm.setSmtpSecure')) + '</label></div>' +
      '<div class="adm-field"><label for="adm-smtp-user">' + esc(t('adm.setSmtpUser')) + '</label>' +
        '<input class="pf-input" id="adm-smtp-user" type="text" maxlength="200" value="' + esc(s.smtp_user || '') + '"></div>' +
      '<div class="adm-field"><label for="adm-smtp-pass">' + esc(t('adm.setSmtpPass')) + (s.smtp_pass_set ? ' (' + esc(t('adm.setPassSet')) + ')' : '') + '</label>' +
        '<input class="pf-input" id="adm-smtp-pass" type="password" maxlength="300" autocomplete="new-password"></div>' +
      '<div class="adm-field"><label for="adm-smtp-from">' + esc(t('adm.setSmtpFrom')) + '</label>' +
        '<input class="pf-input" id="adm-smtp-from" type="email" maxlength="200" value="' + esc(s.smtp_from || '') + '"></div>' +
      '<div class="pf-btns"><button class="pf-btn pf-primary" id="adm-save">' + esc(t('adm.setSave')) + '</button></div>' +
      '<div class="pf-lead">' + esc(t('adm.setNote')) + '</div>';

    body.querySelector('#adm-save').addEventListener('click', function () {
      var btn = body.querySelector('#adm-save');
      var payload = {
        reg_mode: body.querySelector('#adm-reg-mode').value,
        delete_grace_days: body.querySelector('#adm-grace').value,
        ticket_email_enabled: body.querySelector('#adm-tk-email').checked,
        smtp_host: (body.querySelector('#adm-smtp-host').value || '').trim(),
        smtp_port: body.querySelector('#adm-smtp-port').value,
        smtp_secure: body.querySelector('#adm-smtp-secure').checked,
        smtp_user: (body.querySelector('#adm-smtp-user').value || '').trim(),
        smtp_pass: body.querySelector('#adm-smtp-pass').value,
        smtp_from: (body.querySelector('#adm-smtp-from').value || '').trim(),
      };
      btn.disabled = true;
      jsonRequest('PUT', '/settings', payload).then(function () {
        loadSettings(body);
        showStatus(panelOf(body), t('adm.setSaved'), true);
      }).catch(function (err) {
        btn.disabled = false;
        showStatus(panelOf(body), err.status === 400 ? t('adm.setInvalid') : t('adm.errGeneric'), false);
      });
    });
  }).catch(function (err) {
    body.innerHTML = '';
    showStatus(panelOf(body), errText(err), false);
  });
}

// ---------- tickets tab ----------

function ticketItem(item, isPending) {
  var head = '<div class="adm-row">' +
    '<span class="adm-nick">' + esc(item.name) + '</span>' +
    '<span class="adm-meta">' + esc(fmtDate(item.created_at)) + (item.email ? ' · ' + esc(item.email) : '') + '</span>' +
    '<button class="adm-mini adm-danger" data-tk-del="' + esc(item.id) + '">' + esc(t('adm.delete')) + '</button>' +
  '</div>';
  var form = '<div class="adm-reply">' +
    '<textarea class="tk-textarea" rows="2" maxlength="2000" data-tk-text="' + esc(item.id) + '" placeholder="' + esc(t('adm.replyPh')) + '">' + esc(item.reply || '') + '</textarea>' +
    '<div class="pf-btns"><button class="adm-mini" data-tk-reply="' + esc(item.id) + '">' + esc(t('adm.replySend')) + '</button></div>' +
  '</div>';
  return '<div class="adm-ticket' + (isPending ? ' adm-ticket-pending' : '') + '">' + head +
    '<div class="tk-msg">' + esc(item.message) + '</div>' + form + '</div>';
}

function loadTickets(body) {
  jsonRequest('GET', '/tickets').then(function (res) {
    var list = res.tickets || [];
    var pending = list.filter(function (x) { return !x.reply; });
    var replied = list.filter(function (x) { return !!x.reply; });
    body.innerHTML =
      '<div class="adm-group">' + esc(t('adm.pendingTickets')) + ' (' + pending.length + ')</div>' +
      (pending.map(function (x) { return ticketItem(x, true); }).join('') || '<div class="pf-lead">' + esc(t('adm.noTickets')) + '</div>') +
      '<div class="adm-group">' + esc(t('adm.repliedTickets')) + ' (' + replied.length + ')</div>' +
      (replied.map(function (x) { return ticketItem(x, false); }).join('') || '<div class="pf-lead">' + esc(t('adm.noTickets')) + '</div>');

    var replies = body.querySelectorAll('[data-tk-reply]');
    for (var i = 0; i < replies.length; i++) {
      replies[i].addEventListener('click', function (e) {
        var id = e.currentTarget.getAttribute('data-tk-reply');
        var text = body.querySelector('[data-tk-text="' + id + '"]').value;
        e.currentTarget.disabled = true;
        jsonRequest('POST', '/tickets/reply', { id: id, reply: text })
          .then(function (r) {
            showStatus(panelOf(body), r.mailError ? t('adm.mailFailed') : t('adm.replyOk'), !r.mailError);
            loadTickets(body);
          })
          .catch(function (err) {
            e.currentTarget.disabled = false;
            showStatus(panelOf(body), errText(err), false);
          });
      });
    }
    var dels = body.querySelectorAll('[data-tk-del]');
    for (var j = 0; j < dels.length; j++) {
      dels[j].addEventListener('click', function (e) {
        var btn = e.currentTarget;
        if (!armButton(btn, t('adm.confirmPurge'))) return;
        jsonRequest('POST', '/tickets/delete', { id: btn.getAttribute('data-tk-del') })
          .then(function () { loadTickets(body); })
          .catch(function (err) { showStatus(panelOf(body), errText(err), false); });
      });
    }
  }).catch(function (err) {
    body.innerHTML = '';
    showStatus(panelOf(body), errText(err), false);
  });
}

// ---------- small plumbing ----------

function panelOf(body) {
  var bd = document.getElementById('admin-backdrop');
  return bd ? bd.querySelector('.adm-panel') : null;
}

/** Returns a refresh callback for the tab list the body belongs to. */
function loadParent(body) {
  return function () {
    var bd = document.getElementById('admin-backdrop');
    var tabs = bd ? bd.querySelectorAll('#adm-tabs .lb-tab') : [];
    for (var i = 0; i < tabs.length; i++) {
      if (tabs[i].classList.contains('active')) {
        tabs[i].click();
        return;
      }
    }
  };
}
