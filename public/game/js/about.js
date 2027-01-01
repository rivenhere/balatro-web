/*
 * about.js — About popup (Discord icon slot). Two feedback channels: "Message the admin" opens
 * the local feedback panel (message this server's admin + read replies), and "Message the site
 * owner" opens the classic form that posts to the official site with a required email. "Save
 * management" opens the save-backup popup. The admin panel entry lives in the personal center.
 */
import { t, uiRoot } from './core.js';
import { openSave } from './save-backup.js';
import { openFeedback, refreshTicketBadge } from './tickets.js';
import { showSiteFeedback } from './site_feedback.js';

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
        '<button id="about-fb">' + t('tk.aboutFb') + '<span class="tk-badge" data-ticket-badge hidden></span></button>' +
        '<button id="about-site">' + t('about.fb') + '</button>' +
        '<button id="about-save">' + t('about.save') + '</button>' +
        '<button id="about-back">' + t('common.back') + '</button>' +
      '</div>' +
    '</div>';
  uiRoot().appendChild(backdrop);
  backdrop.addEventListener('pointerdown', function (e) { backdrop._pressOnSelf = e.target === backdrop; });
  backdrop.addEventListener('click', function (e) { if (e.target === backdrop && backdrop._pressOnSelf && document.elementFromPoint(e.clientX, e.clientY) === backdrop) hideAbout(); });
  document.getElementById('about-back').addEventListener('click', hideAbout);
  document.getElementById('about-fb').addEventListener('click', function () {
    hideAbout();
    openFeedback();
  });
  document.getElementById('about-site').addEventListener('click', function () {
    hideAbout();
    showSiteFeedback();
  });
  document.getElementById('about-save').addEventListener('click', function () {
    hideAbout();
    openSave();
  });
}

export function hideAbout() {
  var bd = document.getElementById('about-backdrop');
  if (bd) bd.classList.remove('show');
}

export function openAbout() {
  ensureAboutUI();
  refreshTicketBadge();
  document.getElementById('about-backdrop').classList.add('show');
}
