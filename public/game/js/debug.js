/*
 * debug.js — portrait tap diagnostics overlay, shown only with ?debug=1: read-only; screenshot it when debugging tap offsets on real devices.
 * Shows viewport/geometry state + the last pointer event's raw client/offset + the coordinates
 * the game actually received (debug-mouse bridge). If the game's coordinates disagree with the visual tap position, compare against this overlay.
 * Side-effect module: evaluating it installs the overlay only when ?debug=1 is present.
 */
import { canvas } from './core.js';
import { IS_TOUCH, rotRemapProto } from './pointer-fix.js';

if (location.search.indexOf('debug=1') !== -1) {
  var dbg = document.createElement('div');
  dbg.id = 'dbg';
  dbg.classList.add('show');
  document.body.appendChild(dbg);
  var dbgState = { ev: '(none)', lastTouch: '(none)' };
  function dbgRender() {
    var r = canvas.getBoundingClientRect();
    var lines = [
      'BUILD 20261122c proto=' + (rotRemapProto ? 'Y' : 'N') + ' touch=' + (IS_TOUCH ? 'Y' : 'N'),
      'viewport ' + window.innerWidth + 'x' + window.innerHeight + ' dpr=' + (window.devicePixelRatio || 1),
      'rot90=' + canvas.classList.contains('rot90') + ' rect ' +
        Math.round(r.left) + ',' + Math.round(r.top) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height),
      'style ' + canvas.style.width + ' x ' + canvas.style.height,
      'fs=' + (typeof (document.documentElement.requestFullscreen || document.documentElement.webkitRequestFullscreen)) +
        ' active=' + !!(document.fullscreenElement || document.webkitFullscreenElement),
      'ua=' + (navigator.userAgent || '').slice(0, 60),
      'ev ' + dbgState.ev,
      'touch ' + dbgState.lastTouch,
      'game ' + (window.__debugMouse || []).slice(-3).join(' | ') || '(none)',
    ];
    dbg.textContent = lines.join('\n');
  }
  ['pointerdown', 'mousedown', 'touchstart', 'touchend'].forEach(function (t) {
    window.addEventListener(t, function (e) {
      var parts = [t, 'tgt=' + (e.target && e.target.id || e.target && e.target.tagName)];
      if (typeof e.clientX === 'number') parts.push('c=' + Math.round(e.clientX) + ',' + Math.round(e.clientY));
      if (typeof e.offsetX === 'number') parts.push('o=' + Math.round(e.offsetX) + ',' + Math.round(e.offsetY));
      if (e.changedTouches && e.changedTouches[0]) {
        parts.push('t0=' + Math.round(e.changedTouches[0].clientX) + ',' + Math.round(e.changedTouches[0].clientY));
      }
      dbgState.ev = parts.join(' ');
      dbgRender();
    }, true);
  });
  setInterval(dbgRender, 600);
  dbgRender();
}
