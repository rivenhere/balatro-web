/*
 * about.js — About popup (Discord icon slot). One "Feedback" button opens a recipient picker:
 * "Message the admin" goes to the local feedback panel (this server's inbox + replies), and
 * "Message Riven" opens the classic form that posts to the official site with a required email.
 * "Save management" opens the save-backup popup; the rivenhere credit links to the official site.
 * The admin panel entry lives in the personal center.
 */
import { t, uiRoot } from './core.js';
import { openSave } from './save-backup.js';
import { openFeedback, refreshTicketBadge } from './tickets.js';
import { showSiteFeedback } from './site_feedback.js';

const OFFICIAL_SITE = 'https://www.025060.xyz';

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
          '<span class="lb-pval"><a href="' + OFFICIAL_SITE + '" target="_blank" rel="noopener noreferrer">rivenhere</a></span></div>' +
        '<button id="about-fb">' + t('about.fb') + '<span class="tk-badge" data-ticket-badge hidden></span></button>' +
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
    openFeedbackPicker();
  });
  document.getElementById('about-save').addEventListener('click', function () {
    hideAbout();
    openSave();
  });
}

/** Recipient picker shown after tapping "Feedback": message Riven or the admin of this server. */
function ensurePickerUI() {
  if (document.getElementById('fb-pick-backdrop')) return;
  var backdrop = document.createElement('div');
  backdrop.id = 'fb-pick-backdrop';
  backdrop.innerHTML =
    '<div class="lb-frame">' +
      '<div class="lb-panel">' +
        '<div class="lb-ptitle">' + t('fb.title') + '</div>' +
        '<button id="fbp-riven">' + t('fb.toRiven') + '</button>' +
        '<button id="fbp-admin">' + t('tk.aboutFb') + '</button>' +
        '<button id="fbp-back">' + t('common.back') + '</button>' +
      '</div>' +
    '</div>';
  uiRoot().appendChild(backdrop);
  backdrop.addEventListener('pointerdown', function (e) { backdrop._pressOnSelf = e.target === backdrop; });
  backdrop.addEventListener('click', function (e) { if (e.target === backdrop && backdrop._pressOnSelf && document.elementFromPoint(e.clientX, e.clientY) === backdrop) hideFeedbackPicker(); });
  document.getElementById('fbp-riven').addEventListener('click', function () {
    hideFeedbackPicker();
    showSiteFeedback();
  });
  document.getElementById('fbp-admin').addEventListener('click', function () {
    hideFeedbackPicker();
    openFeedback();
  });
  document.getElementById('fbp-back').addEventListener('click', hideFeedbackPicker);
}

export function openFeedbackPicker() {
  ensurePickerUI();
  document.getElementById('fb-pick-backdrop').classList.add('show');
}

export function hideFeedbackPicker() {
  var bd = document.getElementById('fb-pick-backdrop');
  if (bd) bd.classList.remove('show');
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
