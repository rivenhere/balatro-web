/*
 * site_feedback.js — "Message the site owner" popup: the classic one-way feedback form that posts
 * to the official site (LB_API /api/feedback) with the device cloud ID and a required email for
 * replies. Local-server messages and replies live in tickets.js (to the admin of this server).
 */
import { t, uiRoot } from './core.js';
import { LB_API, deviceCid } from './player.js';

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
  backdrop.addEventListener('click', function (e) { if (e.target === backdrop && backdrop._pressOnSelf && document.elementFromPoint(e.clientX, e.clientY) === backdrop) hideSiteFeedback(); });
  document.getElementById('fb-back').addEventListener('click', hideSiteFeedback);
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
        body: JSON.stringify({ message: msg, contact: contact, cid: deviceCid(), src: 'balatro' })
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

export function showSiteFeedback() {
  ensureFbUI();
  var state = document.getElementById('fb-state');
  if (state) { state.textContent = ''; state.className = 'fb-state'; }
  document.getElementById('fb-backdrop').classList.add('show');
}

export function hideSiteFeedback() {
  var bd = document.getElementById('fb-backdrop');
  if (bd) bd.classList.remove('show');
}
