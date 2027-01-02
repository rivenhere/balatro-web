// Balatro offline support (service worker).
// Strategy:
// - Small shell assets (HTML/CSS/JS/manifest/icons) are precached at install and served
//   NETWORK-FIRST afterwards: online users always get the latest code on a plain reload,
//   offline users fall back to the cached copy.
// - Big game binaries (engine JS/WASM, game.love parts, fonts) are runtime-cached on first
//   successful fetch and served cache-first, so the whole game is available offline after
//   one full online load without re-downloading tens of megabytes.
// - Navigation requests go network-first and fall back to the cached index.html offline.
// - /api/* is never cached; the game front end already degrades gracefully when offline.
// - VERSION only needs a bump when the big binaries change (their URLs are cache keys);
//   small assets refresh themselves through the network-first strategy.
var VERSION = 'v1';
var CACHE = 'balatro-offline-' + VERSION;
var API_PREFIX = '/api/';
// Big binaries stay cache-first: tens of megabytes that rarely change (bump VERSION when they do).
// Everything else (HTML/CSS/JS, admin panel, manifest, icons) goes network-first.
var BIG_PREFIXES = ['/game/love/', '/game/engine/', '/shared/fonts/'];
var BIG_RE = /\.(wasm|love|png|jpe?g|gif|webp|avif|ttf|otf|woff2?|mp3|ogg|wav)$/i;
function isBigAsset(url) {
  for (var i = 0; i < BIG_PREFIXES.length; i++) {
    if (url.pathname.indexOf(BIG_PREFIXES[i]) === 0) return true;
  }
  return BIG_RE.test(url.pathname);
}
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

  if (isBigAsset(url)) {
    // cache-first: huge binaries stay offline-friendly and stable across deploys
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
    return;
  }

  // small shell asset: network-first so a plain reload always ships the latest code;
  // the cache is updated in the background and used when offline
  event.respondWith(
    fetch(req).then(function (res) {
      if (res && res.ok && res.type === 'basic') {
        var copy = res.clone();
        caches.open(CACHE).then(function (cache) { cache.put(req, copy); });
      }
      return res;
    }).catch(function () {
      return caches.open(CACHE).then(function (cache) {
        return cache.match(req).then(function (hit) { return hit || Response.error(); });
      });
    })
  );
});
