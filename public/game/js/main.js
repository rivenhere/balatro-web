/*
 * main.js — Balatro web loader entry point (local server / self-hosted build).
 *
 * Based on runVersion.js from W0W53R/web-balatro (MIT License, Copyright (c) 2025 W0W53R)
 * and player.js from 2dengine/love.js (MIT License, Copyright (c) 2022 2dengine LLC).
 * Simplified to a single version with a local game.love: no online download or version picker.
 *
 * Owns page boot (package/wasm loading, canvas fitting, local server save sync timing), the
 * popup-language rebuild, bridge command registration and global page listeners. Feature code
 * lives in the sibling modules imported below.
 */
import { canvas, spinner, t, fail, record, loadInfoShow, loadInfoHide, fmtMB } from './core.js';
import './idb-patch.js';
import { setupClipboardBridge, registerBridgeCommand } from './clipboard.js';
import { LB_LOCAL_BASE, getLbName } from './player.js';
import { openLeaderboard, submitScore, syncStats, replayQueuedUploads } from './leaderboard.js';
import { openAbout, openFeedbackPicker } from './about.js';
import { openProfile, ensureAuthenticated } from './account.js';
import { openFeedback } from './tickets.js';
import { showSiteFeedback } from './site_feedback.js';
import { showPrivacy } from './privacy.js';
import { openSave } from './save-backup.js';
import { IS_TOUCH } from './pointer-fix.js';
import './debug.js';

// Replay uploads queued by previous sessions (transient board failures while offline).
replayQueuedUploads();

// Acceptance hooks
window.__getLbNameForTest = getLbName;
window.__balSubmit = submitScore;
window.__balProfile = openProfile;
window.__balTickets = openFeedback;
window.__balTicketForm = openFeedback;
window.__balSiteFeedback = showSiteFeedback;

// Bridge commands dispatched from the game via web-balatro:<command> URLs
registerBridgeCommand('leaderboard', openLeaderboard);
registerBridgeCommand('about', openAbout);
registerBridgeCommand('profile', openProfile);
registerBridgeCommand('admin', function () { window.open(LB_LOCAL_BASE + '/admin/', '_blank'); });
registerBridgeCommand('tickets', openFeedback);
registerBridgeCommand('feedback', openFeedback);
registerBridgeCommand('site-feedback', showSiteFeedback);
registerBridgeCommand('lb-sync', syncStats);
registerBridgeCommand('score-submit', submitScore);

// Rebuild visible DOM popups on language change (the in-game language menu notifies via the web-balatro:lang bridge)
function applyUiLanguage() {
  var ids = ['lb-backdrop', 'about-backdrop', 'fb-pick-backdrop', 'tickets-backdrop', 'fb-backdrop', 'privacy-backdrop', 'save-backdrop', 'lb-optin-backdrop', 'profile-backdrop'];
  var open = {};
  ids.forEach(function (id) {
    var el = document.getElementById(id);
    if (el) {
      if (el.classList.contains('show')) open[id] = true;
      el.remove();
    }
  });
  if (open['lb-backdrop']) openLeaderboard();
  else if (open['about-backdrop']) openAbout();
  else if (open['fb-pick-backdrop']) openFeedbackPicker();
  else if (open['tickets-backdrop']) openFeedback();
  else if (open['fb-backdrop']) showSiteFeedback();
  else if (open['privacy-backdrop']) showPrivacy();
  else if (open['save-backdrop']) openSave();
  else if (open['profile-backdrop']) openProfile();
}
window.addEventListener('balatro-lang-change', applyUiLanguage);

// Save flushing (in-memory FS → IndexedDB) lives in save_sync.js: love.js only flushes on beforeunload,
// and the fnOS app window is an iframe where closing never fires beforeunload.

// WebGL context loss listener: only preventDefault lets the browser restore it later
canvas.addEventListener('webglcontextlost', function (e) {
  record('gl', ['CONTEXT LOST']);
  e.preventDefault();
}, false);
canvas.addEventListener('webglcontextrestored', function () {
  record('gl', ['CONTEXT RESTORED']);
}, false);

// Refocus the canvas when the page gets focus (also needed when embedded in an iframe)
window.onclick = function () { window.focus(); if (canvas) canvas.focus(); };

// DOM input key protection: the game's SDL handlers preventDefault keydown/keypress/keyup, which
// swallows typing/deleting and character insertion in inputs. Remove the block in the capture phase
// (same trick as the paste bridge; the game still gets the key).
['keydown', 'keypress', 'keyup'].forEach(function (type) {
  window.addEventListener(type, function (event) {
    var t = event.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) {
      event.preventDefault = function () { };
    }
  }, true);
});

// Arrow keys/Enter do not scroll the page
var codes = [37, 38, 39, 40, 13];
window.addEventListener('keydown', function (e) {
  var t = e.target;
  if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
  if (codes.indexOf(e.keyCode || e.which || 0) > -1) e.preventDefault();
});

// Single-file package version stamp: must match the first 10 chars of the sha256 of game.love
// (also split into two parts so static hosts with a per-file size cap can serve them).
var GAME_VER = '284de5fbe1';

function start() {
  spinner.className = 'loading';
  setupClipboardBridge();
  loadInfoShow(t('common.prepare'), 0);
  // Local server (self-hosted / self-deployed) save sync: probe and read server saves in parallel with the
  // game package download, so they are ready before love.js starts. installFSHook then overwrites the
  // in-memory FS right after IDBFS has read back local saves.
  var serverSyncReady = (window.BalatroServerSync && window.BalatroServerSync.prepare)
    ? window.BalatroServerSync.prepare() : Promise.resolve(false);

  // Try the single file first; on 404 read and concatenate the parts in order.
  var GAME_PARTS = ['game/love/game.love.part1', 'game/love/game.love.part2'];
  function readData(res) {
    // Streaming read: show progress while downloading (fall back to a whole-buffer read if Content-Length is missing or the engine lacks streams)
    var total = parseInt(res.headers.get('Content-Length') || '0', 10) || 0;
    if (!res.body || !res.body.getReader) {
      return res.arrayBuffer().then(function (buf) {
        loadInfoShow(t('common.loaded') + ' ' + fmtMB(buf.byteLength), 1);
        return new Uint8Array(buf);
      });
    }
    var reader = res.body.getReader();
    var t0 = Date.now(), got = 0, chunks = [];
    function pump() {
      return reader.read().then(function (r) {
        if (r.done) return;
        chunks.push(r.value);
        got += r.value.length;
        var pct = total ? Math.round(got / total * 100) : 0;
        loadInfoShow(t('common.loaded') + ' ' + (total ? fmtMB(got) + ' / ' + fmtMB(total) + '（' + pct + '%）' : fmtMB(got)) +
          ' · ' + Math.round((Date.now() - t0) / 1000) + 's', total ? got / total : 0);
        return pump();
      });
    }
    return pump().then(function () {
      var data = new Uint8Array(got);
      for (var i = 0, o = 0; i < chunks.length; i++) { data.set(chunks[i], o); o += chunks[i].length; }
      return data;
    });
  }
  function loadParts(i, acc) {
    if (i >= GAME_PARTS.length) {
      loadInfoShow(t('common.startEngine'), 1);
      var data = new Uint8Array(acc.total);
      var o = 0;
      for (var k = 0; k < acc.chunks.length; k++) { data.set(acc.chunks[k], o); o += acc.chunks[k].length; }
      return data;
    }
    return fetch(GAME_PARTS[i] + '?v=' + GAME_VER, { cache: 'force-cache' }).then(function (res) {
      if (!res.ok) throw new Error(GAME_PARTS[i] + ' HTTP ' + res.status);
      return readData(res);
    }).then(function (part) {
      acc.chunks.push(part);
      acc.total += part.byteLength;
      loadInfoShow(t('common.loaded') + ' ' + fmtMB(acc.total) + '（' + t('common.partShard') + ' ' + (i + 1) + '/' + GAME_PARTS.length + '）', (i + 1) / GAME_PARTS.length);
      return loadParts(i + 1, acc);
    });
  }
  fetch('game/love/game.love?v=' + GAME_VER, { cache: 'force-cache' }).then(function (res) {
    if (res.ok) return readData(res).then(function (data) {
      loadInfoShow(t('common.startEngine'), 1);
      return data;
    });
    loadInfoShow(t('common.loadParts'), 0);
    return loadParts(0, { chunks: [], total: 0 });
  }).then(function (data) {

    var Module = window.Module || {};
    window.Module = Module;
    Module.INITIAL_MEMORY = 268435456;
    Module.canvas = canvas;
    Module.printErr = console.error;
    Module.arguments = ['game.love']; // first argument is the package path
    Module.preRun = [
      function () {
        Module.addRunDependency('fp game.love');
        Module.FS_createDataFile('/', 'game.love', data, true, true, true);
        Module.removeRunDependency('fp game.love');
        // Local server save hydration: IDBFS has read back local saves and Lua has not started yet,
        // so merge the server's slot saves into the in-memory FS before the game boots
        if (window.BalatroServerSync) window.BalatroServerSync.onPreRun(Module);
      }
    ];
    Module.onRuntimeInitialized = function () {
      spinner.className = 'hidden';
      loadInfoHide();
      canvas.style.display = 'block';
      canvas.focus();
      fitCanvas();
      if (window.BalatroServerSync) window.BalatroServerSync.onRuntimeReady();
    };

    // Proportional canvas scaling and centering: the backing size is set by love.js from the game window (conf.lua 1280×720);
    // stretching to fill the window via CSS (e.g. 1280×800) makes the two axis scales differ, so mouse hit areas drift
    // tens of pixels from the picture — unnoticeable on big buttons, but enough to miss the 44px main-menu icons.
    // Uniform scaling keeps both axes equal, so hit areas = picture; it recomputes when canvas size changes on fullscreen toggle.
    // Phone portrait (same IS_TOUCH + portrait check as Gold Miner): rotate the 16:9 game by 90°,
    // centered with Gold Miner's left/top 50% + translate(-50%,-50%) rotate(90deg);
    // rotation is around the box center so the AABB stays screen-centered; back in landscape, clear inline styles to restore
    // the native inset:0 + margin:auto centering and avoid leftover left/top/margin offsets.
    function isPortraitPhone() {
      return IS_TOUCH && window.innerHeight > window.innerWidth;
    }
    function fitCanvas() {
      var bw = canvas.width, bh = canvas.height;
      if (!bw || !bh) return;
      var portrait = isPortraitPhone();
      canvas.classList.toggle('rot90', portrait);
      var ui = document.getElementById('rot-root'); // popup mount layer rotates with the canvas
      if (ui) ui.classList.toggle('rot90', portrait);
      var vw = portrait ? window.innerHeight : window.innerWidth; // available length along the game's horizontal axis after rotation
      var vh = portrait ? window.innerWidth : window.innerHeight; // available length along the game's vertical axis
      var s = Math.min(vw / bw, vh / bh);
      canvas.style.width = Math.round(bw * s) + 'px';
      canvas.style.height = Math.round(bh * s) + 'px';
      if (portrait) {
        canvas.style.margin = '0';
        canvas.style.left = '50%';
        canvas.style.top = '50%';
        canvas.style.transform = 'translate(-50%, -50%) rotate(90deg)';
      } else {
        canvas.style.margin = '';
        canvas.style.left = '';
        canvas.style.top = '';
        canvas.style.transform = '';
      }
    }
    window.addEventListener('resize', fitCanvas);
    window.addEventListener('orientationchange', fitCanvas);
    new MutationObserver(fitCanvas).observe(canvas, { attributes: true, attributeFilter: ['width', 'height'] });

    // The runtime script exports Love(Module). Fetch same-origin love.wasm into Module.wasmBinary first:
    // love.min.js is a SINGLE_FILE build (wasm embedded as a data: URI), and emscripten fetches that
    // data: URI on startup — blocked where CSP restricts connect-src
    // ("both async and sync fetching of the wasm failed"). Providing wasmBinary makes
    // emscripten prefer it, which works in both environments and skips base64 decoding.
    fetch('game/engine/love.wasm', { cache: 'no-cache' }).then(function (r) {
      if (!r.ok) throw new Error('love.wasm HTTP ' + r.status);
      return r.arrayBuffer();
    }).then(function (wb) {
      Module.wasmBinary = new Uint8Array(wb);
      var s = document.createElement('script');
      s.type = 'text/javascript';
      s.src = 'game/engine/love.min.js';
      s.async = true;
      s.onerror = function () { fail(t('common.errEngine')); };
      s.onload = function () {
        serverSyncReady.then(function () {
          try {
            window.Love(Module);
          } catch (e) {
            fail(e && e.message ? e.message : String(e));
          }
        });
      };
      document.body.appendChild(s);
    }).catch(function (err) {
      fail(err && err.message ? err.message : String(err));
    });
  }).catch(function (err) {
    fail(err && err.message ? err.message : String(err));
  });
}

// Local server present → register/login before loading the game; no local server → play directly
// (browser IndexedDB saves with manual export/import).
ensureAuthenticated().then(function (ok) {
  if (ok) start();
});
