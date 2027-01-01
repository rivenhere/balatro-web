/*
 * about.js — About popup (Discord icon slot) + feedback popup (goes straight to the site owner;
 * email required, channel marked src:'balatro'). "Save management" button opens the save-backup
 * popup; the admin button appears only when the current session belongs to an admin account (the
 * first registered account).
 */
import { t, esc, uiRoot } from './core.js';
import { deviceCid, LB_LOCAL_BASE, LB_API } from './player.js';
import { openSave } from './save-backup.js';
import { openAdmin } from './admin.js';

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
        '<button id="about-fb">' + t('about.fb') + '</button>' +
        '<button id="about-save">' + t('about.save') + '</button>' +
        '<button id="about-admin" hidden>' + esc(t('adm.title')) + '</button>' +
        '<button id="about-back">' + t('common.back') + '</button>' +
      '</div>' +
    '</div>';
  uiRoot().appendChild(backdrop);
  backdrop.addEventListener('pointerdown', function (e) { backdrop._pressOnSelf = e.target === backdrop; });
  backdrop.addEventListener('click', function (e) { if (e.target === backdrop && backdrop._pressOnSelf && document.elementFromPoint(e.clientX, e.clientY) === backdrop) hideAbout(); });
  document.getElementById('about-back').addEventListener('click', hideAbout);
  document.getElementById('about-fb').addEventListener('click', showFb);
  document.getElementById('about-save').addEventListener('click', function () {
    hideAbout();
    openSave();
  });
  document.getElementById('about-admin').addEventListener('click', function () {
    hideAbout();
    openAdmin();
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

function ensureFbUI() {
  if (document.getElementById('fb-backdrop')) return;
  var backdrop = document.createElement('div');
  backdrop.id = 'fb-backdrop';
  backdrop.innerHTML =
    '<div class="lb-frame">' +
      '<div class="lb-panel">' +
        '<div class="lb-ptitle">' + t('fb.title') + '</div>' +
        '<div class="lb-cid" id="fb-cid-line" hidden>' + t('common.cloudId') + ' <span></span></div>' +
        '<p class="fb-lead">' + t('fb.lead') + '</p>' +
        '<textarea id="fb-msg" maxlength="1000" rows="5" placeholder="' + t('fb.msgPh') + '"></textarea>' +
        '<input type="email" id="fb-contact" maxlength="200" placeholder="' + t('fb.contactPh') + '">' +
        '<div class="fb-actions">' +
          '<button id="fb-send">' + t('fb.send') + '</button>' +
          '<button id="fb-back">' + t('common.back') + '</button>' +
        '</div>' +
        '<span id="fb-state"></span>' +
        '<p class="fb-privacy">' + t('fb.privacy') + '</p>' +
      '</div>' +
    '</div>';
  uiRoot().appendChild(backdrop);
  backdrop.addEventListener('pointerdown', function (e) { backdrop._pressOnSelf = e.target === backdrop; });
  backdrop.addEventListener('click', function (e) { if (e.target === backdrop && backdrop._pressOnSelf && document.elementFromPoint(e.clientX, e.clientY) === backdrop) hideFb(); });
  document.getElementById('fb-back').addEventListener('click', hideFb);
  var cidLine = document.getElementById('fb-cid-line');
  var myCid = deviceCid();
  if (myCid) {
    cidLine.querySelector('span').textContent = myCid;
    cidLine.hidden = false;
  }

  var fbMsg = document.getElementById('fb-msg');
  var fbContact = document.getElementById('fb-contact');
  var fbSend = document.getElementById('fb-send');
  var fbState = document.getElementById('fb-state');
  function setFbState(text, kind) {
    fbState.textContent = text;
    fbState.className = 'fb-state' + (kind ? ' ' + kind : '');
  }
  fbSend.addEventListener('click', function () {
    var msg = (fbMsg.value || '').trim();
    if (!msg) { setFbState(t('fb.errNoMsg'), 'err'); fbMsg.focus(); return; }
    var contact = (fbContact.value || '').trim();
    if (!contact) { setFbState(t('fb.errNoContact'), 'err'); fbContact.focus(); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact)) {
      setFbState(t('fb.errEmail'), 'err'); fbContact.focus(); return;
    }
    fbSend.disabled = true;
    setFbState(t('fb.sending'), '');
    try {
      fetch(LB_API + '/api/feedback', {
        method: 'POST',
        body: JSON.stringify({ message: msg, contact: contact, src: 'balatro' })
      }).then(function (r) { return r.json(); }).then(function (j) {
        if (j && j.ok) {
          fbMsg.value = '';
          setFbState(t('fb.ok'), 'ok');
        } else {
          setFbState(t('fb.failPrefix') + ((j && j.error) || t('fb.failUnavailable')), 'err');
        }
      }).catch(function () {
        setFbState(t('fb.failNetwork'), 'err');
      }).then(function () { fbSend.disabled = false; });
    } catch (_) {
      fbSend.disabled = false;
      setFbState(t('fb.failUnsupported'), 'err');
    }
  });
}

export function showFb() {
  ensureFbUI();
  var state = document.getElementById('fb-state');
  if (state) { state.textContent = ''; state.className = 'fb-state'; }
  document.getElementById('fb-backdrop').classList.add('show');
}

export function hideFb() {
  var bd = document.getElementById('fb-backdrop');
  if (bd) bd.classList.remove('show');
}

export function hideAbout() {
  var bd = document.getElementById('about-backdrop');
  if (bd) bd.classList.remove('show');
}

export function openAbout() {
  ensureAboutUI();
  refreshAdminEntry();
  document.getElementById('about-backdrop').classList.add('show');
}
