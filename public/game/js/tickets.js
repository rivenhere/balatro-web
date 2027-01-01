/*
 * tickets.js — in-site feedback + inbox popup, backed by the local server's SQLite `tickets` table.
 * Players submit feedback here (no external service), and read admin replies in the inbox; unread
 * replies drive a red dot on the About entry. Email collection is controlled by the database setting
 * `ticket_email_enabled` (admin panel).
 */
import { t, esc, uiRoot, record } from './core.js';
import { LB_LOCAL_BASE, deviceCid } from './player.js';

const API = LB_LOCAL_BASE + '/api/local';
const cidQuery = function () {
  var cid = deviceCid();
  return cid ? '?cid=' + encodeURIComponent(cid) : '';
};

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

function ensureBackdrop() {
  var bd = document.getElementById('tickets-backdrop');
  if (!bd) {
    bd = document.createElement('div');
    bd.id = 'tickets-backdrop';
    bd.addEventListener('pointerdown', function (e) { bd._pressOnSelf = e.target === bd; });
    bd.addEventListener('click', function (e) {
      if (e.target === bd && bd._pressOnSelf && document.elementFromPoint(e.clientX, e.clientY) === bd) {
        hideTickets();
      }
    });
    uiRoot().appendChild(bd);
  }
  return bd;
}

function frame(html) {
  var bd = ensureBackdrop();
  bd.innerHTML = '<div class="lb-frame"><div class="lb-panel tk-panel">' + html + '</div></div>';
  bd.classList.add('show');
  return bd.querySelector('.tk-panel');
}

function showErr(panel, message) {
  var el = panel.querySelector('.tk-err');
  if (el) {
    el.textContent = message;
    el.hidden = false;
  }
  record('error', ['tickets:', message]);
}

function fmtDate(iso) {
  return typeof iso === 'string' && iso.length >= 16 ? iso.replace('T', ' ').slice(0, 16) : '';
}

export function hideTickets() {
  var bd = document.getElementById('tickets-backdrop');
  if (bd) bd.classList.remove('show');
}

/** Update every red-dot badge in the UI from the server's unread reply count. */
export function refreshTicketBadge() {
  return jsonRequest('GET', '/tickets/unread' + cidQuery()).then(function (res) {
    var badges = document.querySelectorAll('[data-ticket-badge]');
    for (var i = 0; i < badges.length; i++) {
      var n = res.unread || 0;
      badges[i].textContent = n > 0 ? (n > 9 ? '9+' : String(n)) : '';
      badges[i].hidden = n === 0;
    }
    return res.unread || 0;
  }).catch(function () { return 0; });
}

/** Feedback form (replaces the old external /api/feedback popup). */
export function openTicketForm() {
  var status = { ticket_email_enabled: false };
  var panel = frame(
    '<div class="lb-ptitle">' + esc(t('tk.fbTitle')) + '</div>' +
    '<div class="pf-lead">' + esc(t('tk.lead')) + '</div>' +
    '<div class="tk-err" hidden></div>' +
    '<form id="tk-form">' +
      '<textarea class="tk-textarea" id="tk-msg" maxlength="1000" rows="5" placeholder="' + esc(t('tk.placeholder')) + '"></textarea>' +
      '<div class="tk-row" id="tk-name-row"><input class="pf-input" id="tk-name" type="text" maxlength="20" placeholder="' + esc(t('tk.namePh')) + '"></div>' +
      '<div class="tk-row" id="tk-email-row" hidden><input class="pf-input" id="tk-email" type="email" maxlength="200" placeholder="' + esc(t('tk.emailPh')) + '"></div>' +
      '<div class="pf-btns"><button class="pf-btn pf-primary" type="submit">' + esc(t('tk.send')) + '</button>' +
      '<button class="pf-btn" id="tk-back" type="button">' + esc(t('common.back')) + '</button></div>' +
    '</form>'
  );

  panel.querySelector('#tk-back').addEventListener('click', hideTickets);
  jsonRequest('GET', '/status' + cidQuery()).then(function (res) {
    status = res;
    panel.querySelector('#tk-email-row').hidden = !status.ticket_email_enabled;
  }).catch(function () { });

  panel.querySelector('#tk-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var errEl = panel.querySelector('.tk-err');
    if (errEl) errEl.hidden = true;
    var msg = (panel.querySelector('#tk-msg').value || '').trim();
    if (!msg) {
      showErr(panel, t('tk.errEmpty'));
      panel.querySelector('#tk-msg').focus();
      return;
    }
    var payload = { message: msg, cid: deviceCid() };
    var name = (panel.querySelector('#tk-name').value || '').trim();
    if (name) payload.name = name;
    var emailRow = panel.querySelector('#tk-email-row');
    if (!emailRow.hidden) {
      var email = (panel.querySelector('#tk-email').value || '').trim();
      if (email) {
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
          showErr(panel, t('tk.errEmail'));
          return;
        }
        payload.email = email;
      }
    }
    var submit = panel.querySelector('#tk-form button[type=submit]');
    submit.disabled = true;
    jsonRequest('POST', '/tickets', payload).then(function () {
      panel.innerHTML =
        '<div class="lb-ptitle">' + esc(t('tk.fbTitle')) + '</div>' +
        '<div class="pf-lead">' + esc(t('tk.sent')) + '</div>' +
        '<div class="pf-btns">' +
          '<button class="pf-btn pf-primary" id="tk-inbox">' + esc(t('tk.aboutInbox')) + '</button>' +
          '<button class="pf-btn" id="tk-close">' + esc(t('common.back')) + '</button>' +
        '</div>';
      panel.querySelector('#tk-inbox').addEventListener('click', function () { openTickets(); });
      panel.querySelector('#tk-close').addEventListener('click', hideTickets);
      refreshTicketBadge();
    }).catch(function () {
      submit.disabled = false;
      showErr(panel, t('tk.errGeneric'));
    });
  });
}

/** Inbox: own tickets + admin replies; unread replies are marked read when opened. */
export function openTickets() {
  frame('<div class="pf-lead">' + esc(t('common.loading')) + '</div>');
  jsonRequest('GET', '/tickets' + cidQuery()).then(function (res) {
    var list = res.tickets || [];
    var items = list.map(function (item) {
      var when = fmtDate(item.created_at);
      return '<div class="tk-item' + (item.unread ? ' tk-unread' : '') + '" data-id="' + esc(item.id) + '">' +
        '<div class="tk-meta">' + esc(item.name) + (when ? ' · ' + esc(when) : '') + '</div>' +
        '<div class="tk-msg">' + esc(item.message) + '</div>' +
        (item.reply
          ? '<div class="tk-reply"><span class="tk-reply-label">' + esc(t('tk.reply')) + '</span>' + esc(item.reply) + '</div>'
          : '<div class="tk-pending">' + esc(t('tk.pending')) + '</div>') +
      '</div>';
    }).join('');
    var panel = frame(
      '<div class="lb-ptitle">' + esc(t('tk.title')) + '</div>' +
      '<div class="tk-err" hidden></div>' +
      '<div class="tk-list">' + (items || '<div class="pf-lead">' + esc(t('tk.empty')) + '</div>') + '</div>' +
      '<div class="pf-btns">' +
        '<button class="pf-btn pf-primary" id="tk-new">' + esc(t('tk.fbTitle')) + '</button>' +
        '<button class="pf-btn" id="tk-close">' + esc(t('common.back')) + '</button>' +
      '</div>'
    );
    panel.querySelector('#tk-new').addEventListener('click', openTicketForm);
    panel.querySelector('#tk-close').addEventListener('click', hideTickets);

    // Mark unread replies as seen on opening the inbox
    var unread = list.filter(function (item) { return item.unread; });
    if (unread.length) {
      Promise.all(unread.map(function (item) {
        return jsonRequest('POST', '/tickets/read', { id: item.id, cid: deviceCid() }).catch(function () { });
      })).then(refreshTicketBadge);
    }
  }).catch(function () {
    var panel = frame(
      '<div class="lb-ptitle">' + esc(t('tk.title')) + '</div>' +
      '<div class="pf-lead">' + esc(t('tk.errGeneric')) + '</div>' +
      '<div class="pf-btns"><button class="pf-btn" id="tk-close">' + esc(t('common.back')) + '</button></div>'
    );
    panel.querySelector('#tk-close').addEventListener('click', hideTickets);
  });
}
