/*
 * server_sync.js — local server (self-hosted / self-deployed) save sync (v0.2: independent saves per slot).
 *
 * The save directory is split into 4 slots, each with its own revision (ETag), never overwriting each other:
 *   slot 0 = shared root files (settings.jkr / metrics.jkr, etc.)
 *   slots 1/2/3 = the three game profile directories (profile.jkr / save.jkr / meta.jkr ...)
 *
 * Approach inspired by the panda-995/balatro-nas repo (simplified v0.2, no login/uid):
 *   1. On page start, probe same-origin /api/local/status; if a local server responds, GET /api/local/save
 *      to read all slot snapshots (each with its own ETag). Without a local server (e.g. a pure static site) the module stays idle.
 *   2. After love.js mounts IDBFS and reads back local browser saves, but before Lua reads saves (preRun),
 *      merge the server's slot snapshots into the in-memory FS so the game starts with the server saves.
 *      If the server has no saves yet, keep local saves and upload them per slot after startup.
 *   3. Whenever the game writes/deletes a save file, web_patches.lua fires the web-balatro:fs-dirty bridge → notifyDirty();
 *      coalesce the batch, compare per slot, and PUT only the changed slots to /api/local/save/:slot.
 *   4. Optimistic locking: PUT carries If-Match: <that slot's ETag>; if another page wrote the same slot first the server returns 412,
 *      and auto-save stops with a prompt to "export this page's progress first, then load the server save". Unconfirmed snapshots are
 *      recorded per slot in localStorage (journal) so uploads resume after offline/reload and unsent progress is not overwritten by an old save.
 *   5. Offline progress (v0.3): the last agreed per-slot ETags are kept in localStorage as a baseline (keyed by account uid).
 *      When a boot that was played offline (or logged out, e.g. the subway case) comes back online, each slot is fingerprinted before
 *      hydration: server unchanged + local ahead → the local save is kept and uploaded; both sides changed → the local copy is preserved
 *      into an empty profile slot (2/3) while the server slot wins, so nothing is silently lost. Requires crypto.subtle (HTTPS / secure
 *      context); without it the legacy behavior applies (server save wins).
 */
(function () {
  'use strict';

  var SAVE_DIR = '/home/web_user/love/game';
  var JOURNAL_KEY = 'balatro_local_sync_journal';
  var DEVICE_KEY = 'balatro_device_id';
  var BASELINE_KEY = 'balatro_save_baseline';
  var PREV_UID_KEY = 'balatro_sync_last_uid';
  var BUCKETS = ['0', '1', '2', '3'];
  var MAX_BYTES = 8 * 1024 * 1024;
  var REQ_TIMEOUT = 15000;
  var RETRY_MS = 3000;
  var DEBOUNCE_MS = 120;
  var HIDE_MS = 2600;
  var API = (location.pathname || '').replace(/\/[^/]*$/, '').replace(/\/$/, '') + '/api/local';

  var enabled = false;   // Local server detected
  var ready = false;     // Server saves have been read (writes allowed only after that)
  var revision = {};     // slot → current server ETag
  var confirmed = {};    // slot → canonical snapshot acknowledged by the server (JSON string)
  var attempt = {};      // slot → canonical snapshot in flight / pending submission
  var remoteFiles = {};  // slot → server file table
  var baseline = {};     // slot → last agreed server ETag ("both sides had this content"), per uid; null = unknown
  var syncUid = 'anon';  // account context for the baseline (status.account.uid, or 'anon')
  var prevSessionUid = null; // who the server last saw playing on this device (guards offline progress ownership)
  var decisionPromise = null; // pending offline-progress decision (hydrates once)
  var journal = null;    // Unconfirmed snapshots from last time (localStorage, per slot)
  var mode = 'idle';     // hydrate (server has saves, overwrite local) | seed (server empty, upload local)
                         // | pending (journal has slots to upload) | conflict | nosync
  var blocked = false;
  var started = false;
  var hydrated = false;
  var persistPending = false;
  var running = false;
  var retryTimer = null;
  var pendingTimer = null;
  var hideTimer = null;
  var ui = null;
  var state = { kind: '', button: false };

  function t(key) { return window.BalatroUI ? BalatroUI.t(key) : key; }
  function log(msg) { try { console.log('[server-sync] ' + msg); } catch (e) { } }

  function timeoutSignal(ms) {
    try { return AbortSignal.timeout(ms); } catch (e) {
      var ctrl = new AbortController();
      setTimeout(function () { ctrl.abort(); }, ms);
      return ctrl.signal;
    }
  }

  // ---------- Snapshot encoding/decoding ----------
  function bytesToBase64(bytes) {
    var s = '', chunk = 0x8000;
    for (var i = 0; i < bytes.length; i += chunk) {
      s += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(s);
  }
  function base64ToBytes(b64) {
    var s = atob(b64), bytes = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i);
    return bytes;
  }
  // Canonical snapshot: serialize with sorted keys so the same file set always yields the same string (matches ETag semantics)
  function canonical(files) {
    var keys = Object.keys(files).sort();
    var out = {};
    for (var i = 0; i < keys.length; i++) out[keys[i]] = files[keys[i]];
    return JSON.stringify({ version: 1, files: out });
  }
  // Parse the aggregate response: {version:2, slots:{"0".."3":{etag, files}}}
  function parseAggregate(text) {
    try {
      var obj = JSON.parse(text);
      if (!obj || obj.version !== 2 || !obj.slots || typeof obj.slots !== 'object') return null;
      var out = {};
      for (var i = 0; i < BUCKETS.length; i++) {
        var b = BUCKETS[i];
        var slot = obj.slots[b];
        if (!slot || typeof slot.etag !== 'string' || !slot.files || typeof slot.files !== 'object') return null;
        var keys = Object.keys(slot.files);
        for (var j = 0; j < keys.length; j++) {
          if (typeof slot.files[keys[j]] !== 'string') return null;
        }
        out[b] = { etag: slot.etag, files: slot.files };
      }
      return out;
    } catch (e) { return null; }
  }
  // Save-dir relative path → slot + path within the slot (1/ 2/ 3/ belong to that profile, everything else to shared slot 0)
  function bucketOf(path) {
    var m = /^([123])\/(.+)$/.exec(path);
    return m ? { bucket: m[1], key: m[2] } : { bucket: '0', key: path };
  }
  function readFilesFromFS() {
    var FS = window.Module && Module.FS;
    var out = {};
    if (!FS || !FS.analyzePath(SAVE_DIR).exists) return out;
    (function walk(dir) {
      FS.readdir(dir).forEach(function (name) {
        if (name === '.' || name === '..') return;
        var full = dir.replace(/\/$/, '') + '/' + name;
        if (FS.isDir(FS.stat(full).mode)) walk(full);
        else out[full.slice(SAVE_DIR.length + 1)] = bytesToBase64(FS.readFile(full));
      });
    })(SAVE_DIR);
    return out;
  }
  // Canonical snapshot of the current FS grouped by slot { "0": str, "1": str, ... }
  function snapshotBuckets() {
    var groups = slotFileGroups();
    var out = {};
    BUCKETS.forEach(function (b) { out[b] = canonical(groups[b]); });
    return out;
  }
  // Current FS file table grouped per slot: { "0": {key: b64}, "1": {...}, ... }
  function slotFileGroups() {
    var files = readFilesFromFS();
    var groups = { '0': {}, '1': {}, '2': {}, '3': {} };
    Object.keys(files).forEach(function (path) {
      var b = bucketOf(path);
      groups[b.bucket][b.key] = files[path];
    });
    return groups;
  }
  // ---------- Device identity + offline-progress baseline (localStorage) ----------
  function deviceLabel() {
    var ua = navigator.userAgent || '';
    if (/iPhone/.test(ua)) return 'iPhone';
    if (/iPad/.test(ua)) return 'iPad';
    if (/Android/.test(ua)) return 'Android';
    if (/Windows/.test(ua)) return 'Windows';
    if (/Mac OS/.test(ua)) return 'Mac';
    if (/Linux/.test(ua)) return 'Linux';
    return 'Web';
  }
  function deviceId() {
    try {
      var id = localStorage.getItem(DEVICE_KEY);
      if (!id) {
        var rnd = '';
        if (window.crypto && crypto.getRandomValues) {
          var a = new Uint8Array(2);
          crypto.getRandomValues(a);
          for (var i = 0; i < a.length; i++) rnd += ('0' + a[i].toString(16)).slice(-2);
        } else rnd = String(Math.floor(Math.random() * 0xffff));
        id = deviceLabel() + '-' + rnd;
        localStorage.setItem(DEVICE_KEY, id);
      }
      return id;
    } catch (e) { return 'unknown'; }
  }
  // Baseline = the server ETags from the last time local and server content were in agreement
  // (after a confirmed upload or a completed hydration), keyed by account uid.
  function loadBaseline() {
    baseline = { '0': null, '1': null, '2': null, '3': null };
    try {
      var raw = localStorage.getItem(BASELINE_KEY);
      if (!raw) return;
      var entry = JSON.parse(raw);
      if (!entry || entry.version !== 1 || entry.uid !== syncUid || !entry.slots) return;
      BUCKETS.forEach(function (b) {
        if (typeof entry.slots[b] === 'string' && /^"[0-9a-f]{64}"$/.test(entry.slots[b])) baseline[b] = entry.slots[b];
      });
    } catch (e) { }
  }
  function persistBaseline() {
    try {
      localStorage.setItem(BASELINE_KEY, JSON.stringify({ version: 1, uid: syncUid, slots: baseline }));
    } catch (e) { }
  }
  function sha256hex(str) {
    var bytes = new TextEncoder().encode(str);
    return crypto.subtle.digest('SHA-256', bytes).then(function (buf) {
      var arr = new Uint8Array(buf), hex = '';
      for (var i = 0; i < arr.length; i++) hex += ('0' + arr[i].toString(16)).slice(-2);
      return hex;
    });
  }
  // Merge per-slot file maps into a flat file map under SAVE_DIR
  function mergeBuckets(remote) {
    var files = {};
    BUCKETS.forEach(function (b) {
      var map = remote[b] || {};
      Object.keys(map).forEach(function (key) {
        files[b === '0' ? key : b + '/' + key] = map[key];
      });
    });
    return files;
  }

  function applyFiles(files) {
    var FS = window.Module && Module.FS;
    if (!FS) throw new Error('FS not ready');
    var keys = Object.keys(files);
    // Validate all paths first; abort on any invalid entry so no half-written save set is left behind
    keys.forEach(function (k) {
      if (!k || k.indexOf('..') !== -1 || k.charAt(0) === '/' || /[\\:*?"<>|]/.test(k)) {
        throw new Error('illegal save path: ' + k);
      }
    });
    if (FS.analyzePath(SAVE_DIR).exists) {
      (function clear(dir) {
        FS.readdir(dir).forEach(function (name) {
          if (name === '.' || name === '..') return;
          var full = dir.replace(/\/$/, '') + '/' + name;
          if (FS.isDir(FS.stat(full).mode)) { clear(full); FS.rmdir(full); }
          else FS.unlink(full);
        });
      })(SAVE_DIR);
      FS.rmdir(SAVE_DIR);
    }
    FS.mkdirTree(SAVE_DIR);
    keys.forEach(function (k) {
      var dest = SAVE_DIR + '/' + k;
      FS.mkdirTree(dest.slice(0, dest.lastIndexOf('/')));
      FS.writeFile(dest, base64ToBytes(files[k]));
    });
  }

  // ---------- journal (unconfirmed per-slot snapshots in localStorage) ----------
  function readJournal() {
    try {
      var raw = localStorage.getItem(JOURNAL_KEY);
      if (!raw) return null;
      var entry = JSON.parse(raw);
      if (!entry || entry.version !== 2 || !entry.buckets || typeof entry.buckets !== 'object') return null;
      var buckets = {};
      for (var i = 0; i < BUCKETS.length; i++) {
        var b = BUCKETS[i];
        var item = entry.buckets[b];
        if (item === undefined) continue;
        if (typeof item.base !== 'string' || typeof item.attempt !== 'string' ||
            typeof item.latest !== 'string' || !/^"[0-9a-f]{64}"$/.test(item.base)) {
          return null;
        }
        buckets[b] = item;
      }
      return { version: 2, buckets: buckets };
    } catch (e) { }
    return null;
  }
  function writeJournal(entry) {
    try {
      if (entry) localStorage.setItem(JOURNAL_KEY, JSON.stringify(entry));
      else localStorage.removeItem(JOURNAL_KEY);
    } catch (e) { }
  }
  // Build the journal from attempt / confirmed / latest: only record slots not yet confirmed by the server
  function buildJournal(latest) {
    var buckets = {};
    var any = false;
    for (var i = 0; i < BUCKETS.length; i++) {
      var b = BUCKETS[i];
      if (attempt[b] === confirmed[b]) { attempt[b] = null; continue; }
      if (attempt[b] === null) {
        if (latest[b] === confirmed[b]) continue;
        attempt[b] = latest[b];
      }
      buckets[b] = { base: revision[b], attempt: attempt[b], latest: latest[b] };
      any = true;
    }
    return any ? { version: 2, buckets: buckets } : null;
  }
  function recordJournal() {
    if (!enabled || !ready) return;
    var latest;
    try { latest = snapshotBuckets(); } catch (e) { return; }
    writeJournal(buildJournal(latest));
  }

  // ---------- Status notice (small bottom-left panel, shown only when a local server is detected) ----------
  function ensureUI() {
    if (ui) return ui;
    var panel = document.createElement('div');
    panel.id = 'server-sync';
    panel.hidden = true;
    var msg = document.createElement('span');
    msg.className = 'server-sync-msg';
    msg.setAttribute('role', 'status');
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'server-sync-btn';
    btn.hidden = true;
    btn.addEventListener('click', function () {
      writeJournal(null); // discard this page's unsynced progress (the user was told to export it first), then reload the server save
      location.reload();
    });
    panel.appendChild(msg);
    panel.appendChild(btn);
    document.body.appendChild(panel);
    ui = { panel: panel, msg: msg, btn: btn };
    return ui;
  }
  function render(kind, opts) {
    state.kind = kind;
    state.button = !!(opts && opts.button);
    if (!document.body) return;
    var u = ensureUI();
    if (hideTimer) { clearTimeout(hideTimer); hideTimer = null; }
    u.panel.hidden = false;
    u.panel.className = 'server-sync-' + kind;
    u.msg.textContent = t('sync.' + kind);
    u.btn.hidden = !state.button;
    if (state.button) u.btn.textContent = t('sync.loadServer');
    if (kind === 'loaded' || kind === 'connected' || kind === 'saved') {
      hideTimer = setTimeout(function () {
        hideTimer = null;
        if (ui) ui.panel.hidden = true;
      }, HIDE_MS);
    }
  }
  window.addEventListener('balatro-lang-change', function () {
    if (ui && !ui.panel.hidden) render(state.kind, { button: state.button });
  });

  // ---------- Before boot: probe + read the server save ----------
  function resetBucketState() {
    BUCKETS.forEach(function (b) {
      revision[b] = null;
      confirmed[b] = canonical({});
      attempt[b] = null;
      remoteFiles[b] = {};
    });
  }

  function decideMode() {
    var pending = false;
    var conflict = false;
    var pendingJournal = journal && journal.buckets ? journal.buckets : null;
    if (pendingJournal) {
      BUCKETS.forEach(function (b) {
        var item = pendingJournal[b];
        if (!item) return;
        if (item.latest === confirmed[b]) return; // this slot is already on the server
        if (item.base === revision[b]) {
          attempt[b] = item.attempt;
          pending = true;
        } else if (item.attempt === confirmed[b]) {
          attempt[b] = item.attempt;
          pending = true;
        } else {
          conflict = true;
        }
      });
    }
    if (conflict) { mode = 'conflict'; return; }
    if (pending) { mode = 'pending'; return; }
    if (journal) writeJournal(null);
    var anyRemote = BUCKETS.some(function (b) { return Object.keys(remoteFiles[b]).length > 0; });
    mode = anyRemote ? 'hydrate' : 'seed';
  }

  function prepare() {
    if (!window.fetch) return Promise.resolve(false);
    return fetch(API + '/status', { cache: 'no-cache', signal: timeoutSignal(3000) })
      .then(function (res) { return res.ok ? res.json() : null; })
      .then(function (st) {
        if (!(st && st.ok === true && st.local === true)) return false;
        enabled = true;
        syncUid = st.account && st.account.uid ? String(st.account.uid) : 'anon';
        loadBaseline();
        try {
          prevSessionUid = localStorage.getItem(PREV_UID_KEY);
          localStorage.setItem(PREV_UID_KEY, syncUid);
        } catch (e) { prevSessionUid = null; }
        render('reading');
        return fetch(API + '/save', { cache: 'no-store', signal: timeoutSignal(REQ_TIMEOUT) })
          .then(function (res) {
            if (!res.ok) throw new Error('HTTP ' + res.status);
            return res.text().then(function (text) {
              var agg = parseAggregate(text);
              if (!agg) throw new Error('bad save payload');
              resetBucketState();
              var count = 0;
              BUCKETS.forEach(function (b) {
                revision[b] = agg[b].etag;
                confirmed[b] = canonical(agg[b].files);
                remoteFiles[b] = agg[b].files;
                count += Object.keys(agg[b].files).length;
              });
              ready = true;
              journal = readJournal();
              decideMode();
              log('server save ready (mode=' + mode + ', ' + count + ' files)');
              return true;
            });
          })
          .catch(function (err) {
            console.error('[server-sync] cannot read server save', err);
            ready = false;
            mode = 'nosync';
            render('readFail');
            return false;
          });
      })
      .catch(function () { return false; });
  }

  // ---------- Hydration at boot: love.js has already read back the local IDB save before preRun (IDBFS populate),
  // and Lua has not started yet; merging the server's slot saves into the in-memory FS lets the game boot straight from the server save.
  // (A syncfs(true) hook is kept as well: if populate ever finishes after preRun, the merge runs again in its callback.)
  function hydrateNow() {
    if (hydrated || !enabled || !ready || mode !== 'hydrate') return;
    try {
      applyFiles(mergeBuckets(remoteFiles));
      hydrated = true;
      persistPending = true;
      BUCKETS.forEach(function (b) { baseline[b] = revision[b]; });
      persistBaseline();
      log('hydrated server save (' + BUCKETS.map(function (b) {
        return b + ':' + Object.keys(remoteFiles[b]).length;
      }).join(', ') + ')');
    } catch (e) {
      console.error('[server-sync] hydrate failed', e);
      mode = 'nosync';
      render('readFail');
    }
  }

  // Offline-progress-aware decision: fingerprint the local FS per slot (before overwriting) and compare
  // against the server ETags and the last-agreed baseline:
  //   local == server                       → nothing to do;
  //   server slot empty                     → keep local (it uploads right after boot);
  //   local slot empty                      → take the server save;
  //   server unchanged since baseline       → local is ahead (offline progress): keep local, upload after boot;
  //   local unchanged since baseline        → another device updated the server: take the server save;
  //   both changed (profile slots)          → copy the local content into an empty profile slot (2/3) and let
  //                                           the server slot win, so the offline progress stays playable;
  //   both changed, no empty slot / slot 0  → server wins (logged, unavoidable without a merge UI).
  // Keep-local and copied slots are picked up by flush() automatically (latest ≠ confirmed) and uploaded
  // with the server's current ETag, which is safe: the server side was not changed for kept slots.
  function fingerprintDecision() {
    if (!window.crypto || !crypto.subtle || typeof crypto.subtle.digest !== 'function' || typeof TextEncoder === 'undefined') {
      return Promise.reject(new Error('subtle crypto unavailable'));
    }
    var groups = slotFileGroups();
    return Promise.all(BUCKETS.map(function (b) {
      return sha256hex(canonical(groups[b])).then(function (hex) { return { slot: b, etag: '"' + hex + '"' }; });
    })).then(function (results) {
      if (hydrated) return true;
      var localEtags = {};
      results.forEach(function (r) { localEtags[r.slot] = r.etag; });

      var merged = {};
      var targetsUsed = {};
      var kept = [], copied = [];
      // Copy slot b's local content into an empty profile slot (2/3) so the offline progress stays playable;
      // returns the target slot or null when none is free.
      function copyLocalToEmpty(b) {
        if (b === '0') return null;
        for (var ti = 0; ti < BUCKETS.length; ti++) {
          var tSlot = BUCKETS[ti];
          if (tSlot === b || tSlot === '0' || targetsUsed[tSlot]) continue;
          if (Object.keys(remoteFiles[tSlot]).length > 0) continue;
          var map = groups[b];
          Object.keys(map).forEach(function (k) { merged[tSlot + '/' + k] = map[k]; });
          targetsUsed[tSlot] = true;
          copied.push(b + '→' + tSlot);
          return tSlot;
        }
        return null;
      }
      BUCKETS.forEach(function (b) {
        var serverEt = revision[b];
        var localEt = localEtags[b];
        var baseEt = baseline[b] || null;
        var serverHas = Object.keys(remoteFiles[b]).length > 0;
        var localHas = Object.keys(groups[b]).length > 0;

        function useServer() {
          var map = remoteFiles[b];
          Object.keys(map).forEach(function (k) {
            merged[b === '0' ? k : b + '/' + k] = map[k];
          });
          baseline[b] = serverEt; // local content becomes the server content: agreed again
        }
        function useLocal() {
          var map = groups[b];
          Object.keys(map).forEach(function (k) {
            merged[b === '0' ? k : b + '/' + k] = map[k];
          });
          kept.push(b); // baseline stays: not agreed until flush() uploads this slot
        }

        if (localEt === serverEt) { useServer(); return; }
        if (!serverHas) { useLocal(); return; }
        if (!localHas) { useServer(); return; }
        if (baseEt === serverEt) {
          // Server unchanged since the last sync and the local content is ahead. That is exactly the
          // offline-progress case — but only when this device last played under the same account.
          // Under a different identity (logged out, switched account) the local content is foreign:
          // never overwrite the account save, preserve it in an empty profile slot instead.
          if (prevSessionUid === syncUid) { useLocal(); return; }
          if (!copyLocalToEmpty(b)) {
            log('slot ' + b + ': foreign local progress and no empty profile slot — the server save wins');
          }
          useServer();
          return;
        }
        if (baseEt === localEt) { useServer(); return; }
        // both sides changed since the last sync (or no baseline): preserve the local copy in an empty profile slot
        if (!copyLocalToEmpty(b)) {
          log('slot ' + b + ' changed on both sides and no empty profile slot is left: the server save wins');
        }
        useServer();
      });

      applyFiles(merged);
      hydrated = true;
      persistPending = true;
      persistBaseline();
      if (copied.length) log('offline progress preserved into empty profile slot(s): ' + copied.join(', '));
      if (kept.length) log('local-ahead slots kept for upload: ' + kept.join(', '));
      log('hydrated with offline-progress check (' + BUCKETS.map(function (b) {
        return b + ':' + Object.keys(merged).length;
      }).join(' ') + ')');
      return true;
    });
  }

  // Decide + hydrate before Lua starts. The fingerprint work is async, so while it runs the engine boot
  // is held with a run dependency (main.js preRun already uses the same mechanism).
  function decideHydration(Module) {
    if (hydrated || !enabled || !ready || mode !== 'hydrate') return Promise.resolve(false);
    var dep = null;
    try {
      if (Module && typeof Module.addRunDependency === 'function') {
        dep = 'fp server-sync-decide';
        Module.addRunDependency(dep);
      }
    } catch (e) { dep = null; }
    return fingerprintDecision()
      .catch(function (err) {
        console.error('[server-sync] offline-progress check failed; hydrating the server save', err);
        hydrateNow();
      })
      .then(function () {
        if (dep) { try { Module.removeRunDependency(dep); } catch (e) { } }
        return true;
      });
  }

  function installFSHook(Module) {
    var FS = Module && Module.FS;
    if (!FS || typeof FS.syncfs !== 'function' || FS.__serverSyncHooked) return;
    FS.__serverSyncHooked = true;
    var orig = FS.syncfs;
    FS.syncfs = function (populate, cb) {
      if (populate !== true) return orig.call(FS, populate, cb);
      return orig.call(FS, true, function (err) {
        try {
          if (!decisionPromise) decisionPromise = decideHydration(Module);
        } catch (e) { console.error('[server-sync] hydrate failed', e); }
        Promise.resolve(decisionPromise).then(function () { if (cb) cb(err); }, function () { if (cb) cb(err); });
      });
    };
  }

  // Called from run.js Module.preRun: install hooks and decide+hydrate (IDBFS has already read back the local save)
  function onPreRun(Module) {
    installFSHook(Module);
    if (!decisionPromise) decisionPromise = decideHydration(Module);
  }

  // Called from run.js Module.onRuntimeInitialized: the runtime is ready and Lua is about to start
  function onRuntimeReady() {
    if (!enabled) return;
    if (persistPending) {
      persistPending = false;
      // Write the hydrated save back to local IDB (via save_sync.js's debounced flush to avoid concurrent syncfs)
      if (window.BalatroSave) window.BalatroSave.notify();
    }
    start();
  }

  function start() {
    if (started || !enabled) return;
    started = true;
    if (mode === 'conflict') {
      blocked = true;
      render('localConflict', { button: true });
      return;
    }
    if (mode === 'hydrate') {
      render('loaded');
      changed(); // pick up slots the decision kept locally (offline progress / copies): upload them right away
    } else if (mode === 'seed') {
      render('connected');
      changed(); // no save on the server yet: upload the local save (if any) per slot
    } else if (mode === 'pending') {
      render('pending');
      changed(); // then submit the slots pending in the journal
    }
  }

  // ---------- Runtime: save changed → compare per slot → PUT only the changed slots ----------
  function changed() {
    if (!enabled || !ready || blocked || !started) return;
    if (pendingTimer) return;
    pendingTimer = setTimeout(function () {
      pendingTimer = null;
      if (blocked) return;
      if (running || retryTimer) recordJournal();
      else flush();
    }, DEBOUNCE_MS);
  }

  function flush() {
    if (!enabled || !ready || blocked || running || retryTimer) return;
    var latest;
    try { latest = snapshotBuckets(); } catch (e) { console.error('[server-sync] snapshot failed', e); return; }

    // Clear attempts that already match the server
    for (var i = 0; i < BUCKETS.length; i++) {
      var b = BUCKETS[i];
      if (attempt[b] === confirmed[b]) attempt[b] = null;
    }
    // Find a slot to upload: prefer a recorded attempt, otherwise a slot whose current snapshot differs from the confirmed version
    var target = null;
    for (var j = 0; j < BUCKETS.length; j++) {
      var slot = BUCKETS[j];
      if (attempt[slot] === null && latest[slot] !== confirmed[slot]) attempt[slot] = latest[slot];
      if (attempt[slot] !== null) { target = slot; break; }
    }
    writeJournal(buildJournal(latest));
    if (target === null) {
      if (state.kind === 'saving' || state.kind === 'pending') render('saved');
      return;
    }

    var body = attempt[target];
    if (body.length > MAX_BYTES) {
      blocked = true;
      render('tooBig', { button: true });
      return;
    }
    running = true;
    render('saving');
    fetch(API + '/save/' + target, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'If-Match': revision[target], 'X-Device-Id': deviceId() },
      body: body,
      keepalive: body.length <= 64 * 1024,
      signal: timeoutSignal(REQ_TIMEOUT),
    }).then(function (res) {
      if (res.status === 412) {
        running = false;
        blocked = true;
        render('conflict', { button: true });
        return;
      }
      if (res.status === 413) {
        running = false;
        blocked = true;
        render('tooBig', { button: true });
        return;
      }
      var next = res.headers.get('ETag');
      if (!res.ok || !next) throw new Error('HTTP ' + res.status);
      revision[target] = next;
      confirmed[target] = body;
      attempt[target] = null;
      baseline[target] = next; // uploaded: local and server agree again
      persistBaseline();
      running = false;
      flush(); // Continue with other changed slots; when all are uploaded, flush clears the journal and shows saved
    }).catch(function (err) {
      running = false;
      console.error('[server-sync] cannot write server save', err);
      render('writeFail');
      retryTimer = setTimeout(function () { retryTimer = null; flush(); }, RETRY_MS);
    });
  }

  function notifyDirty() {
    if (!enabled || !started || blocked) return;
    changed();
  }

  // The page reloads after a local import (backup file): record the imported result per slot in the journal first,
  // so the next start uploads it in pending mode instead of being overwritten by the old server save.
  function markLocalReplacement() {
    if (!enabled || !ready || blocked) return;
    try {
      var latest = snapshotBuckets();
      BUCKETS.forEach(function (b) { attempt[b] = latest[b]; });
      writeJournal(buildJournal(latest));
      log('local import marked for upload');
    } catch (e) { console.warn('[server-sync] markLocalReplacement failed', e); }
  }

  // Identity change (login/register/logout/delete from the profile popup): discard this page's
  // per-slot journal so the reload re-probes against the new storage (per-uid slots vs shared slots).
  // The baseline is kept: it is keyed by uid, so logging back into the same account still protects
  // offline progress, while a different account simply finds no baseline for itself.
  // Unsynced writes live in the FS/IDB and get seeded into the new context on the next boot.
  function resetIdentity() {
    writeJournal(null);
    journal = null;
    log('identity changed: sync journal cleared (reload pending)');
  }

  window.BalatroServerSync = {
    prepare: prepare,
    onPreRun: onPreRun,
    onRuntimeReady: onRuntimeReady,
    notifyDirty: notifyDirty,
    markLocalReplacement: markLocalReplacement,
    resetIdentity: resetIdentity,
    isEnabled: function () { return enabled; },
    isActive: function () { return enabled && ready && !blocked; },
  };
})();
