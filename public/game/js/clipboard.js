/*
 * clipboard.js — love.js <-> browser clipboard bridge and the web-balatro: URL command dispatcher.
 * Feature modules register their commands via registerBridgeCommand('leaderboard', openLeaderboard) so this
 * module never has to import them (keeps the import graph one-way).
 */
var bridgeCommands = {};

// Register a handler for web-balatro:<name>[:<arg>] URLs opened by the game (e.g. leaderboard, about, lb-sync, score-submit).
export function registerBridgeCommand(name, fn) {
  bridgeCommands[name] = fn;
}

/**
 * love.js keeps the clipboard inside wasm; the game sends requests via openURL (window.open),
 * and the page reads/writes the browser clipboard and mirrors it to an FS file.
 * (from setupClipboardBridge in W0W53R/web-balatro's runVersion.js)
 */
export function setupClipboardBridge() {
  var CLIPBOARD_FILE = 'web_clipboard.html'; // relative to the emscripten FS root
  var BRIDGE_PREFIX = 'web-balatro:';

  var lastText = '';
  var lastPasteEvent = 0;

  function writeClipboardFile(text) {
    if (typeof text !== 'string') text = lastText;
    lastText = text;
    if (!Module.FS_createDataFile) return;
    try { Module.FS_unlink('/' + CLIPBOARD_FILE); } catch (e) { }
    try {
      Module.FS_createDataFile('/', CLIPBOARD_FILE, new TextEncoder().encode(text), true, true, true);
    } catch (e) {
      console.error('Could not write clipboard file', e);
    }
  }

  function fallbackCopy(text) {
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
  }

  function writeBrowserClipboard(text) {
    writeClipboardFile(text);
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).catch(function () { fallbackCopy(text); });
    } else {
      fallbackCopy(text);
    }
  }

  function readBrowserClipboard() {
    // Ctrl+V content has already arrived through the paste event
    if (Date.now() - lastPasteEvent < 1000 || !(navigator.clipboard && navigator.clipboard.readText)) {
      writeClipboardFile(lastText);
      return;
    }
    navigator.clipboard.readText().then(
      function (text) { writeClipboardFile(text); },
      function () { writeClipboardFile(lastText); }
    );
  }

  // SDL cancels the Ctrl+V keydown, so the browser never fires the paste event.
  // Let the browser handle paste (the game still receives the key).
  window.addEventListener('keydown', function (event) {
    if ((event.ctrlKey || event.metaKey) && (event.code === 'KeyV' || event.key === 'v' || event.key === 'V')) {
      event.preventDefault = function () { };
    }
  }, true);

  document.addEventListener('paste', function (event) {
    // Let the browser paste normally into DOM inputs (feedback, rename, ...).
    var t = event.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
    var text = event.clipboardData && event.clipboardData.getData('text/plain');
    if (typeof text === 'string') {
      lastPasteEvent = Date.now();
      writeClipboardFile(text);
    }
    event.preventDefault();
  });

  // Tell the game the bridge is ready (see web_patches.lua); the FS only exists after love.js boots.
  var markerTimer = setInterval(function () {
    if (!(window.Module && Module.FS_createDataFile && Module.calledRun)) return;
    clearInterval(markerTimer);
    try {
      Module.FS_createDataFile('/', 'web_bridge_ready', new Uint8Array([49]), true, true, true);
    } catch (e) { }
  }, 50);

  window.open = function (url) {
    if (typeof url === 'string' && url.startsWith(BRIDGE_PREFIX)) {
      var body = url.slice(BRIDGE_PREFIX.length);
      var split = body.indexOf(':');
      var command = split === -1 ? body : body.slice(0, split);
      var arg = '';
      try { arg = split === -1 ? '' : decodeURIComponent(body.slice(split + 1)); } catch (e) { }

      if (command === 'debug-mouse') {
        try { (window.__debugMouse = window.__debugMouse || []).push(arg); } catch (e) { }
        return null;
      }
      if (command === 'clipboard-write') writeBrowserClipboard(arg);
      else if (command === 'clipboard-read') readBrowserClipboard();
      else if (command === 'fs-dirty') {
        if (window.BalatroSave) window.BalatroSave.notify();
        if (window.BalatroServerSync) window.BalatroServerSync.notifyDirty();
      }
      else if (command === 'lang') { if (window.BalatroUI) BalatroUI.setLang(arg); }
      else if (Object.prototype.hasOwnProperty.call(bridgeCommands, command)) {
        bridgeCommands[command](arg);
        return null;
      }
      return null;
    }
    // External links: navigate by synthesizing an <a target="_blank"> click instead of window.open —
    // some embedded browsers (e.g. ZCode's embedded page) open a tab on your behalf yet still return null,
    // so falling back to an anchor after window.open "fails" opens two tabs from one click.
    // Transient user activation from the real click is still valid, so popup blockers allow the anchor.
    try {
      var a = document.createElement('a');
      a.href = url;
      a.target = '_blank';
      a.rel = 'noopener';
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      a.remove();
    } catch (e) { }
    return null;
  };
}
