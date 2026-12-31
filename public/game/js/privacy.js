/*
 * privacy.js — privacy popup (copy structure mirrors 3D-Breakout's privacy terms; cloud ID styling aligned).
 */
import { t, uiRoot } from './core.js';
import { deviceCid } from './player.js';

function ensurePrivacyUI() {
  if (document.getElementById('privacy-backdrop')) return;
  var backdrop = document.createElement('div');
  backdrop.id = 'privacy-backdrop';
  var myCid = deviceCid();
  var cidLine = myCid
    ? '<div class="lb-cid">' + t('common.cloudId') + ' <span>' + myCid + '</span></div>'
    : '';
  backdrop.innerHTML =
    '<div class="lb-frame">' +
      '<div class="lb-panel">' +
        '<div class="lb-ptitle">' + t('privacy.title') + '</div>' +
        cidLine +
        '<div class="lb-privacy-text">' +
          t('privacy.l1') + '<br>' +
          t('privacy.l2') + '<br>' +
          t('privacy.l3') + '<br>' +
          t('privacy.l4') + '<br>' +
          t('privacy.l5') + '<br>' +
          t('privacy.l6') + '<br>' +
          t('privacy.l7') + '<br>' +
          t('privacy.l8') + '<br>' +
          t('privacy.l9') + '<br>' +
          t('privacy.l10') +
        '</div>' +
        '<button id="privacy-back">' + t('common.back') + '</button>' +
      '</div>' +
    '</div>';
  uiRoot().appendChild(backdrop);
  backdrop.addEventListener('pointerdown', function (e) { backdrop._pressOnSelf = e.target === backdrop; });
  backdrop.addEventListener('click', function (e) { if (e.target === backdrop && backdrop._pressOnSelf && document.elementFromPoint(e.clientX, e.clientY) === backdrop) hidePrivacy(); });
  document.getElementById('privacy-back').addEventListener('click', hidePrivacy);
}

export function showPrivacy() {
  ensurePrivacyUI();
  document.getElementById('privacy-backdrop').classList.add('show');
}

export function hidePrivacy() {
  var bd = document.getElementById('privacy-backdrop');
  if (bd) bd.classList.remove('show');
}
