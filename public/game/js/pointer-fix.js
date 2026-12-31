/*
 * pointer-fix.js — phone portrait rotation support: rotated 90° canvas, coordinate remapping
 * (prototype getters + per-event fallback) and the automatic fullscreen-on-tap attempt.
 * Side-effect module: evaluating it installs the prototype patches / listeners.
 */
import { canvas } from './core.js';

// Phone portrait rotation — same approach as Gold Miner's app/index.html:
// 1) Touch detection uses ontouchstart/maxTouchPoints (same as Gold Miner; matchMedia
//    pointer:coarse does not fire in the user's phone webview)
// 2) Rotation and centering share one CSS rule: left/top 50% + translate(-50%,-50%) rotate(90deg)
// 3) Coordinates: Ruffle reads offsetX (the browser's native inverse mapping of the CSS transform, which is
//    why Gold Miner hits correctly with zero code); love.js's SDL reads clientX − getBoundingClientRect()
//    and converts itself (observed in love.min.js: SDL1 Browser glue, __fillMouseEventData and
//    touch handling all use clientX−rect.left and never use pointer events), so after rotation we
//    must invert the mapping. Redefine clientX/clientY on the Touch / MouseEvent PROTOTYPES
//    (Touch also has pageX/pageY): under rot90, map screen coordinates back through the exact
//    geometric inverse of rotate(90deg) into the canvas client space. SDL (touch + mouse), synthesized
//    mouse events and pointer events all pass through one exit, instead of rewriting instance
//    properties per event — on some phone engines defineProperty on Touch instances fails or the object is frozen, which made real-device clicks miss.
export var IS_TOUCH = 'ontouchstart' in window || (navigator.maxTouchPoints || 0) > 0;

function rotPairFromClient(ox, oy) {
  if (!canvas.classList.contains('rot90')) return null;
  var r = canvas.getBoundingClientRect();
  if (!r.width || !r.height) return null;
  var W = parseFloat(canvas.style.width), H = parseFloat(canvas.style.height);
  if (!W || !H) return null;
  // Exact geometric inverse of rotate(90deg) (around the box center, same centering as Gold Miner):
  // local x = clientY − AABB.top; local y = AABB.right − clientX.
  // Then invert SDL's conversion (gameX=(clientX−left)×(canvas.width/rect.width)) to get client',
  // so gameX = local coordinate × (canvas.width / box width), the same conversion as when unrotated.
  var lx = oy - r.top, ly = r.left + r.width - ox;
  return [r.left + lx * (r.width / W), r.top + ly * (r.height / H)];
}
function rotPairFromPage(ox, oy) {
  var sx = window.scrollX || 0, sy = window.scrollY || 0;
  var t = rotPairFromClient(ox - sx, oy - sy);
  return t ? [t[0] + sx, t[1] + sy] : null;
}
export var rotRemapProto = (function () {
  var T = window.Touch, M = window.MouseEvent;
  if (!T || !M) return false;
  var origT = {}, origM = {}, ok = true;
  ['clientX', 'clientY', 'pageX', 'pageY'].forEach(function (p) {
    var d = Object.getOwnPropertyDescriptor(T.prototype, p);
    if (d && d.get && d.configurable) origT[p] = d; else ok = false;
  });
  ['clientX', 'clientY'].forEach(function (p) {
    var d = Object.getOwnPropertyDescriptor(M.prototype, p);
    if (d && d.get && d.configurable) origM[p] = d; else ok = false;
  });
  if (!ok) return false;
  function patch(proto, prop, orig, make) {
    // make returns null/undefined for "no transform" (not rotated or geometry unavailable).
    // Replace only with a finite number and fall back to the original otherwise — previously make's null
    // was returned as the result, so on desktop (never rot90) clientX read as null and clicks broke.
    Object.defineProperty(proto, prop, {
      get: function () {
        var v = make.call(this);
        return (typeof v === 'number' && isFinite(v)) ? v : orig.get.call(this);
      },
      set: undefined, configurable: true, enumerable: orig.enumerable,
    });
  }
  try {
    patch(T.prototype, 'clientX', origT.clientX, function () {
      var t = rotPairFromClient(origT.clientX.get.call(this), origT.clientY.get.call(this));
      return t && t[0];
    });
    patch(T.prototype, 'clientY', origT.clientY, function () {
      var t = rotPairFromClient(origT.clientX.get.call(this), origT.clientY.get.call(this));
      return t && t[1];
    });
    patch(T.prototype, 'pageX', origT.pageX, function () {
      var t = rotPairFromPage(origT.pageX.get.call(this), origT.pageY.get.call(this));
      return t && t[0];
    });
    patch(T.prototype, 'pageY', origT.pageY, function () {
      var t = rotPairFromPage(origT.pageX.get.call(this), origT.pageY.get.call(this));
      return t && t[1];
    });
    patch(M.prototype, 'clientX', origM.clientX, function () {
      var t = rotPairFromClient(origM.clientX.get.call(this), origM.clientY.get.call(this));
      return t && t[0];
    });
    patch(M.prototype, 'clientY', origM.clientY, function () {
      var t = rotPairFromClient(origM.clientX.get.call(this), origM.clientY.get.call(this));
      return t && t[1];
    });
    return true;
  } catch (e) {
    // On any failure: restore all original descriptors and use the per-event fallback
    try {
      Object.defineProperties(T.prototype, origT);
      Object.defineProperties(M.prototype, origM);
    } catch (e2) { }
    return false;
  }
})();

if (!rotRemapProto) {
  // Fallback: rewrite instance properties per event in the capture phase (mouse events prefer offsetX — the browser's native inverse mapping)
  function remapRotatedEvent(e) {
    if (!canvas.classList.contains('rot90')) return;
    var r = canvas.getBoundingClientRect();
    if (!r.width || !r.height) return;
    var W = parseFloat(canvas.style.width), H = parseFloat(canvas.style.height);
    if (!W || !H) return;
    var fix = function (obj, lx, ly) {
      if (!obj || obj.__rot) return;
      var nx = r.left + lx * (r.width / W);
      var ny = r.top + ly * (r.height / H);
      Object.defineProperty(obj, 'clientX', { value: nx });
      Object.defineProperty(obj, 'clientY', { value: ny });
      Object.defineProperty(obj, 'pageX', { value: nx });
      Object.defineProperty(obj, 'pageY', { value: ny });
      obj.__rot = true;
    };
    if (e.changedTouches) {
      for (var i = 0; i < e.changedTouches.length; i++) {
        var a = e.changedTouches[i];
        fix(a, a.clientY - r.top, r.left + r.width - a.clientX);
      }
      for (var j = 0; j < e.touches.length; j++) {
        var b = e.touches[j];
        fix(b, b.clientY - r.top, r.left + r.width - b.clientX);
      }
      for (var k = 0; k < (e.targetTouches || []).length; k++) {
        var c = e.targetTouches[k];
        fix(c, c.clientY - r.top, r.left + r.width - c.clientX);
      }
    } else {
      var lx = (typeof e.offsetX === 'number') ? e.offsetX : e.clientY - r.top;
      var ly = (typeof e.offsetY === 'number') ? e.offsetY : r.left + r.width - e.clientX;
      fix(e, lx, ly);
    }
  }
  ['touchstart', 'touchmove', 'touchend', 'touchcancel', 'mousedown', 'mousemove', 'mouseup', 'click']
    .forEach(function (t) {
      window.addEventListener(t, function (e) {
        if (e.target === canvas) remapRotatedEvent(e);
      }, true);
    });
}

// Fullscreen (Gold Miner mechanism): lock landscape after entering — a successful lock means the OS displays landscape natively
// and the CSS rotation fallback steps aside; if the lock fails silently, CSS rotation still covers it. Auto-attempt on touchend
// without setting a "done" flag on failure, retrying on every finger lift: requestFullscreen is often rejected
// in embedded webviews like fnOS, and the old touchstart trigger + one-shot flag meant fullscreen never happened again
// (users reported "no auto-fullscreen on tap at phone resolution"); triggering on finger lift also avoids changing the viewport mid-tap.
var fsAutoDone = false;
canvas.addEventListener('touchend', function () {
  if (fsAutoDone || document.fullscreenElement || document.webkitFullscreenElement) {
    fsAutoDone = true;
    return;
  }
  var el = document.documentElement;
  var fn = el.requestFullscreen || el.webkitRequestFullscreen;
  if (!fn) return; // engine does not support it: leave the button for an explicit retry
  var p;
  try { p = fn.call(el); } catch (e) { return; }
  if (p && p.then) {
    p.then(function () {
      fsAutoDone = true;
      try {
        if (screen.orientation && screen.orientation.lock) {
          screen.orientation.lock('landscape').catch(function () { });
        }
      } catch (e2) { }
    }).catch(function () { });
  } else {
    fsAutoDone = true; // legacy webkit API has no Promise; calling it counts as submitted
  }
}, { passive: true });
