/*
 * about.js — About popup (Discord icon slot). "Save management" opens the save-backup popup;
 * "Feedback" and "Inbox" open the local ticket popups; the admin button opens the standalone
 * /admin.html page in a new tab and appears only when the current session belongs to an admin
 * account (the first registered account).
 */
import { t, esc, uiRoot } from './core.js';
import { LB_LOCAL_BASE } from './player.js';
import { openSave } from './save-backup.js';
import { openTicketForm, openTickets, refreshTicketBadge } from './tickets.js';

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
        '<button id="about-fb">' + t('tk.aboutFb') + '</button>' +
        '<button id="about-tickets">' + t('tk.aboutInbox') + '<span class="tk-badge" data-ticket-badge hidden></span></button>' +
        '<button id="about-save">' + t('about.save') + '</button>' +
        '<button id="about-admin" hidden>' + esc(t('adm.title')) + '</button>' +
        '<button id="about-back">' + t('common.back') + '</button>' +
      '</div>' +
    '</div>';
  uiRoot().appendChild(backdrop);
  backdrop.addEventListener('pointerdown', function (e) { backdrop._pressOnSelf = e.target === backdrop; });
  backdrop.addEventListener('click', function (e) { if (e.target === backdrop && backdrop._pressOnSelf && document.elementFromPoint(e.clientX, e.clientY) === backdrop) hideAbout(); });
  document.getElementById('about-back').addEventListener('click', hideAbout);
  document.getElementById('about-fb').addEventListener('click', function () {
    hideAbout();
    openTicketForm();
  });
  document.getElementById('about-tickets').addEventListener('click', function () {
    hideAbout();
    openTickets();
  });
  document.getElementById('about-save').addEventListener('click', function () {
    hideAbout();
    openSave();
  });
  document.getElementById('about-admin').addEventListener('click', function () {
    hideAbout();
    window.open(LB_LOCAL_BASE + '/admin.html', '_blank');
  });
}

/** Re-probe the session on every open, so the entry follows login/logout immediately. */
function refreshAdminEntry() {
  fetch(LB_LOCAL_BASE + '/api/local/session', { cache: 'no-cache' })
    .then(function (r) { return r.json(); })
    .then(function (res) {
      var el = document.getElementById('about-admin');
      if (!el) return;
      var acc = res && res.ok === true ? res.account : null;
      el.hidden = !(acc && acc.is_admin);
    })
    .catch(function () { });
}

export function hideAbout() {
  var bd = document.getElementById('about-backdrop');
  if (bd) bd.classList.remove('show');
}

export function openAbout() {
  ensureAboutUI();
  refreshAdminEntry();
  refreshTicketBadge();
  document.getElementById('about-backdrop').classList.add('show');
}
