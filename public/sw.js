// Balatro offline support (service worker).
// Strategy:
// - Small shell assets (HTML/CSS/JS/fonts/manifest/icons) are precached at install.
// - Big game binaries (engine JS/WASM, game.love parts) are runtime-cached on first
//   successful fetch, so the whole game is available offline after one full online load.
// - Navigation requests go network-first and fall back to the cached index.html offline.
// - /api/* is never cached; the game front end already degrades gracefully when offline.
// - Bump VERSION whenever shipped assets change, so clients refresh on the next visit.
var VERSION = 'v1';
var CACHE = 'balatro-offline-' + VERSION;
var API_PREFIX = '/api/';
var SHELL = [
  "/",
  "/index.html",
  "/manifest.webmanifest",
  "/icon-192.png",
  "/icon-512.png",
  "/game/css/style.css",
  "/game/js/about.js",
  "/game/js/account.js",
  "/game/js/clipboard.js",
  "/game/js/core.js",
  "/game/js/debug.js",
  "/game/js/idb-patch.js",
  "/game/js/leaderboard.js",
  "/game/js/main.js",
  "/game/js/player.js",
  "/game/js/pointer-fix.js",
  "/game/js/privacy.js",
  "/game/js/save-backup.js",
  "/game/js/save_sync.js",
  "/game/js/server_sync.js",
  "/game/js/site_feedback.js",
  "/game/js/tickets.js",
  "/game/js/ui_lang.js",
  "/game/js/sw-register.js",
  "/shared/fonts/balatro-cjk.ttf",
  "/shared/fonts/m6x11plus.ttf",
  "/shared/fonts/OFL.txt"
];

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE).then(function (cache) {
      return Promise.allSettled(SHELL.map(function (url) { return cache.add(url); }))
        .then(function () { return self.skipWaiting(); });
    })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (names) {
      return Promise.all(names.filter(function (n) { return n !== CACHE; })
        .map(function (n) { return caches.delete(n); }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (req.method !== 'GET') return;
  if (req.headers.has('range')) return;
  var url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.indexOf(API_PREFIX) === 0) return; // network only, front end handles failures

  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req).catch(function () {
        return caches.open(CACHE).then(function (cache) {
          return cache.match('/index.html').then(function (hit) {
            return hit || Response.error();
          });
        });
      })
    );
    return;
  }

  event.respondWith(
    caches.open(CACHE).then(function (cache) {
      return cache.match(req).then(function (hit) {
        if (hit) return hit;
        return fetch(req).then(function (res) {
          if (res && res.ok && res.type === 'basic') cache.put(req, res.clone());
          return res;
        });
      });
    })
  );
});
