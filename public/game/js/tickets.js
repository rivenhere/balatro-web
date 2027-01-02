/*
 * tickets.js — feedback panel: message the admin of this server and read the replies in one place.
 * Backed by the local server's SQLite `tickets` table: the logged-in account (uid) owns each
 * ticket, the admin replies from /admin/, and unread replies drive a red dot on the About entry.
 * Email collection is controlled by the database setting `ticket_email_enabled`.
 * Each submission returns a one-time lookup code so a logged-out player can still retrieve the
 * admin's reply with that code (+ login username for account tickets) via "Check a ticket by code".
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

function itemHtml(item) {
  var when = fmtDate(item.created_at);
  return '<div class="tk-item' + (item.unread ? ' tk-unread' : '') + '" data-id="' + esc(item.id) + '">' +
    '<div class="tk-meta">' + esc(item.name) + (when ? ' · ' + esc(when) : '') + '</div>' +
    '<div class="tk-msg">' + esc(item.message) + '</div>' +
    (item.reply
      ? '<div class="tk-reply"><span class="tk-reply-label">' + esc(t('tk.reply')) + '</span>' + esc(item.reply) + '</div>'
      : '<div class="tk-pending">' + esc(t('tk.pending')) + '</div>') +
  '</div>';
}

/** Unified feedback panel: own messages + admin replies above the form for a new message. */
export function openFeedback(notice, code) {
  frame('<div class="pf-lead">' + esc(t('common.loading')) + '</div>');
  Promise.all([
    jsonRequest('GET', '/tickets' + cidQuery()).catch(function () { return { tickets: [] }; }),
    jsonRequest('GET', '/status' + cidQuery()).catch(function () { return {}; }),
  ]).then(function (res) {
    var list = (res[0] && res[0].tickets) || [];
    var status = res[1] || {};
    renderFeedback(list, status, notice, code);
    // Replies are on screen now: mark them read and clear the red dot.
    var unread = list.filter(function (item) { return item.unread; });
    if (unread.length) {
      Promise.all(unread.map(function (item) {
        return jsonRequest('POST', '/tickets/read', { id: item.id, cid: deviceCid() }).catch(function () { });
      })).then(refreshTicketBadge);
    }
  });
}

function renderFeedback(list, status, notice, code) {
  var items = list.map(itemHtml).join('');
  var panel = frame(
    '<div class="lb-ptitle">' + esc(t('tk.title')) + '</div>' +
    '<div class="pf-lead">' + esc(t('tk.lead')) + '</div>' +
    '<div class="tk-ok"' + (notice ? '' : ' hidden') + '>' + esc(notice || '') + '</div>' +
    (code
      ? '<div class="tk-code-box" id="tk-code-box">' +
          '<div class="tk-code-label">' + esc(t('tk.codeLabel')) + '</div>' +
          '<div class="tk-code-line"><code id="tk-code-val">' + esc(code) + '</code>' +
            '<button class="pf-btn tk-copy" id="tk-code-copy" type="button">' + esc(t('tk.copy')) + '</button></div>' +
          '<div class="tk-code-hint">' + esc(t('tk.saveCode')) + '</div>' +
        '</div>'
      : '') +
    (items ? '<div class="tk-list">' + items + '</div>' : '') +
    '<div class="tk-err" hidden></div>' +
    '<form id="tk-form">' +
      '<textarea class="tk-textarea" id="tk-msg" maxlength="1000" rows="4" placeholder="' + esc(t('tk.placeholder')) + '"></textarea>' +
      (status.ticket_email_enabled
        ? '<div class="tk-row" id="tk-email-row"><input class="pf-input" id="tk-email" type="email" maxlength="200" placeholder="' + esc(t('tk.emailPh')) + '"></div>'
        : '') +
      '<div class="pf-btns">' +
        '<button class="pf-btn pf-primary" type="submit">' + esc(t('tk.send')) + '</button>' +
        '<button class="pf-btn" id="tk-lookup-open" type="button">' + esc(t('tk.lookupOpen')) + '</button>' +
        '<button class="pf-btn" id="tk-back" type="button">' + esc(t('common.back')) + '</button>' +
      '</div>' +
    '</form>'
  );

  var copyBtn = panel.querySelector('#tk-code-copy');
  if (copyBtn) copyBtn.addEventListener('click', function () {
    copyText(code, copyBtn);
  });
  panel.querySelector('#tk-lookup-open').addEventListener('click', renderLookup);
  panel.querySelector('#tk-back').addEventListener('click', hideTickets);
  panel.querySelector('#tk-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var errEl = panel.querySelector('.tk-err');
    var okEl = panel.querySelector('.tk-ok');
    if (errEl) errEl.hidden = true;
    if (okEl) okEl.hidden = true;
    var msg = (panel.querySelector('#tk-msg').value || '').trim();
    if (!msg) {
      showErr(panel, t('tk.errEmpty'));
      panel.querySelector('#tk-msg').focus();
      return;
    }
    var payload = { message: msg };
    var emailEl = panel.querySelector('#tk-email');
    if (emailEl) {
      var email = (emailEl.value || '').trim();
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
    jsonRequest('POST', '/tickets', payload).then(function (res) {
      openFeedback(t('tk.sent'), res && res.code ? res.code : null);
    }).catch(function () {
      submit.disabled = false;
      showErr(panel, t('tk.errGeneric'));
    });
  });
}

/** Anonymous lookup: code (+ login username for account tickets) retrieves one ticket & its reply. */
function renderLookup() {
  var panel = frame(
    '<div class="lb-ptitle">' + esc(t('tk.lookupTitle')) + '</div>' +
    '<div class="pf-lead">' + esc(t('tk.lookupHint')) + '</div>' +
    '<div class="tk-err" hidden></div>' +
    '<form id="tk-lookup-form">' +
      '<div class="tk-row"><input class="pf-input" id="tk-lookup-code" maxlength="40" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="' + esc(t('tk.codePh')) + '"></div>' +
      '<div class="tk-row"><input class="pf-input" id="tk-lookup-user" maxlength="20" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="' + esc(t('tk.usernamePh')) + '"></div>' +
      '<div class="pf-btns">' +
        '<button class="pf-btn pf-primary" type="submit">' + esc(t('tk.lookupBtn')) + '</button>' +
        '<button class="pf-btn" id="tk-lookup-back" type="button">' + esc(t('common.back')) + '</button>' +
      '</div>' +
    '</form>' +
    '<div id="tk-lookup-result"></div>'
  );
  panel.querySelector('#tk-lookup-back').addEventListener('click', function () { openFeedback(); });
  panel.querySelector('#tk-lookup-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var errEl = panel.querySelector('.tk-err');
    errEl.hidden = true;
    var codeEl = panel.querySelector('#tk-lookup-code');
    var userEl = panel.querySelector('#tk-lookup-user');
    var submit = panel.querySelector('#tk-lookup-form button[type=submit]');
    submit.disabled = true;
    jsonRequest('POST', '/tickets/view', {
      code: (codeEl.value || '').trim(),
      username: (userEl.value || '').trim(),
    }).then(function (res) {
      var result = panel.querySelector('#tk-lookup-result');
      result.innerHTML = '<div class="tk-list">' + itemHtml(res.ticket) + '</div>';
      codeEl.value = '';
      userEl.value = '';
      submit.disabled = false;
      codeEl.focus();
    }).catch(function () {
      submit.disabled = false;
      showErr(panel, t('tk.errCode'));
    });
  });
  panel.querySelector('#tk-lookup-code').focus();
}
