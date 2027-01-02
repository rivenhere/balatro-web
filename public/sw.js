// Balatro offline support (service worker).
// Strategy:
// - Small shell assets (HTML/CSS/JS/manifest/icons) are precached at install and served
//   NETWORK-FIRST afterwards: online users always get the latest code on a plain reload,
//   offline users fall back to the cached copy.
// - Big game binaries (engine JS/WASM, game.love parts, fonts) are served CACHE-FIRST
//   (instant, offline-friendly) and revalidated in the background with a conditional request:
//   unchanged files cost one tiny 304, changed files are re-downloaded and replace the cache
//   entry for the next reload (stale variants of the same path with old ?v= are pruned).
// - Navigation requests go network-first and fall back to the cached index.html offline.
// - /api/* is never cached; the game front end already degrades gracefully when offline.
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
  "/game/js/pending_queue.js",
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
    // cache-first serve (instant, works offline) + background conditional revalidation:
    // express.static sends weak ETags, so an unchanged binary costs a tiny 304 while a
    // changed one is re-downloaded once and cached for the next reload. Old ?v= variants
    // of the same path are pruned so replaced love packages do not pile up in the cache.
    event.respondWith(
      caches.open(CACHE).then(function (cache) {
        var revalidate = fetch(req, { cache: 'no-cache' }).then(function (res) {
          if (res && res.ok && res.type === 'basic') {
            var copy = res.clone();
            return cache.put(req, copy).then(function () {
              return cache.keys().then(function (keys) {
                return Promise.all(keys.filter(function (k) {
                  var u = new URL(k.url); // Requests expose .url only, no pathname/search
                  return u.pathname === url.pathname && u.search !== url.search;
                }).map(function (k) { return cache.delete(k); }));
              });
            });
          }
          return null; // 304 or opaque: nothing to update
        }).catch(function () { return null; });
        if ('waitUntil' in event) event.waitUntil(revalidate);
        return cache.match(req).then(function (hit) {
          if (hit) return hit;
          // cold path: wait for the revalidation, fall back to a plain fetch (HTTP cache/network)
          return revalidate.then(function () { return cache.match(req); }).then(function (fresh) {
            return fresh || fetch(req);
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
