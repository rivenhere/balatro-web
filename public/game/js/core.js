/*
 * core.js — shared page utilities for the Balatro web loader.
 * DOM handles, i18n text lookup, console capture, error reporting, popup mount layer and small formatters.
 * All page-side popup text comes from ui_lang.js via window.BalatroUI (not part of the game.love UI).
 */
export var canvas = document.getElementById('canvas');
export var spinner = document.getElementById('spinner');

export function t(key, vars) { return window.BalatroUI ? BalatroUI.t(key, vars) : key; }

// Loading progress (text + thin bar under the red spinner, same idea as Gold Miner's loading page): game.love is ~58MB,
// streamed with live "Loaded x / y MB (p%) · n s"; the text changes during wasm compile/startup.
// Hidden when the game window appears (onRuntimeInitialized) or on error (fail).
var loadInfoEl = document.getElementById('load-info');
export function fmtMB(n) { return (n / 1048576).toFixed(1) + ' MB'; }
export function loadInfoShow(text, ratio) {
  if (!loadInfoEl) return;
  loadInfoEl.firstChild.textContent = text;
  var fill = loadInfoEl.querySelector('.fill');
  if (fill) fill.style.width = Math.round(Math.min(Math.max(ratio, 0), 1) * 100) + '%';
}
export function loadInfoHide() { if (loadInfoEl) loadInfoEl.classList.add('hidden'); }

export function fail(msg) {
  console.error(msg);
  loadInfoHide();
  canvas.style.display = 'none';
  spinner.className = 'error';
  spinner.textContent = msg;
}

// Capture console errors (the love.js runtime and SDL log through console.error)
export var consoleLog = [];
window.__consoleLog = consoleLog; // Debug: readable by acceptance scripts
export function record(kind, args) {
  try {
    var line = '[' + kind + '] ';
    for (var i = 0; i < args.length; i++) {
      var a = args[i];
      line += (typeof a === 'string') ? a : (function () { try { return JSON.stringify(a); } catch (e) { return String(a); } })();
      if (i < args.length - 1) line += ' ';
    }
    consoleLog.push(line);
    if (consoleLog.length > 2000) consoleLog.shift();
  } catch (e) { }
}
var _origError = console.error, _origWarn = console.warn, _origLog = console.log;
console.error = function () { record('error', arguments); return _origError.apply(console, arguments); };
console.warn = function () { record('warn', arguments); return _origWarn.apply(console, arguments); };
console.log = function () { record('log', arguments); return _origLog.apply(console, arguments); };

export function dumpLog() {
  return consoleLog.slice(-14).join('\n') || '(no logs)';
}

// love.js's Exception.cpp patch pops an alert for EVERY C++ love::Exception, including
// ones Lua handles normally while the game keeps running (e.g. "Could not open file xxx (not found)").
// So only log them and never interrupt the game; real Lua errors are shown on screen by love.errhand.
// Treat them as fatal only when the game has not finished booting yet.
window.alert = function (msg) {
  record('alert', [msg]);
  console.error('[alert]', msg);
  if (!(window.Module && window.Module.calledRun)) {
    fail(t('common.errGame') + msg + '\n\n' + t('common.errTail') + '\n' + dumpLog());
  }
};

window.onerror = function (msg) {
  fail(t('common.errScript') + msg + '\n\n' + t('common.errTail') + '\n' + dumpLog());
  return true;
};

// Shared mount layer for our DOM popups: in phone portrait mode the whole layer rotates with the canvas
// (same idea as Gold Miner's #container — a CSS transform makes inner position:fixed elements anchor to
// this layer, so popups rotate with it). On desktop/landscape the layer has no transform and behaves
// exactly like mounting on body. The layer is pointer-events:none (so it never blocks canvas clicks);
// visible popups re-enable interaction, and the #dbg overlay still mounts on body to stay screen-upright.
export function uiRoot() {
  var root = document.getElementById('rot-root');
  if (!root) {
    root = document.createElement('div');
    root.id = 'rot-root';
    if (canvas.classList.contains('rot90')) root.classList.add('rot90');
    document.body.appendChild(root);
  }
  return root;
}

export function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

// Score formatting: thousands separators below 1e7, scientific notation above (matches the game's big-number style)
export function fmtScore(n) {
  n = Number(n) || 0;
  if (!isFinite(n)) return '—';
  if (n < 1e7) return String(Math.floor(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  var e = Math.floor(Math.log10(n));
  return (n / Math.pow(10, e)).toFixed(2) + 'e' + e;
}

// Generic confirmation panel (used by the online join/leave flow and the save-import confirmation;
// reuses leaderboard styling)
export function showOnlineDialog(title, desc, buttons) {
  var bd = document.getElementById('lb-optin-backdrop');
  if (!bd) {
    bd = document.createElement('div');
    bd.id = 'lb-optin-backdrop';
    bd.addEventListener('pointerdown', function (e) { bd._pressOnSelf = e.target === bd; });
    bd.addEventListener('click', function (e) { if (e.target === bd && bd._pressOnSelf && document.elementFromPoint(e.clientX, e.clientY) === bd) bd.classList.remove('show'); });
    uiRoot().appendChild(bd);
  }
  bd.innerHTML = '<div class="lb-frame"><div class="lb-panel">' +
    '<div class="lb-ptitle">' + title + '</div>' +
    '<div class="lb-privacy-text">' + desc + '</div>' +
    '<div id="lb-optin-btns"></div>' +
    '</div></div>';
  var box = bd.querySelector('#lb-optin-btns');
  buttons.forEach(function (b) {
    var el = document.createElement('button');
    el.textContent = b.label;
    el.addEventListener('click', function () {
      bd.classList.remove('show');
      if (b.onClick) b.onClick();
    });
    box.appendChild(el);
  });
  bd.classList.add('show');
}
