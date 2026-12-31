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
 */
(function () {
  'use strict';

  var SAVE_DIR = '/home/web_user/love/game';
  var JOURNAL_KEY = 'balatro_local_sync_journal';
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
    var files = readFilesFromFS();
    var groups = { '0': {}, '1': {}, '2': {}, '3': {} };
    Object.keys(files).forEach(function (path) {
      var b = bucketOf(path);
      groups[b.bucket][b.key] = files[path];
    });
    var out = {};
    BUCKETS.forEach(function (b) { out[b] = canonical(groups[b]); });
    return out;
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
      log('hydrated server save (' + BUCKETS.map(function (b) {
        return b + ':' + Object.keys(remoteFiles[b]).length;
      }).join(', ') + ')');
    } catch (e) {
      console.error('[server-sync] hydrate failed', e);
      mode = 'nosync';
      render('readFail');
    }
  }

  function installFSHook(Module) {
    var FS = Module && Module.FS;
    if (!FS || typeof FS.syncfs !== 'function' || FS.__serverSyncHooked) return;
    FS.__serverSyncHooked = true;
    var orig = FS.syncfs;
    FS.syncfs = function (populate, cb) {
      if (populate !== true) return orig.call(FS, populate, cb);
      return orig.call(FS, true, function (err) {
        try { hydrateNow(); } catch (e) { console.error('[server-sync] hydrate failed', e); }
        if (cb) cb(err);
      });
    };
  }

  // Called from run.js Module.preRun: install hooks and hydrate immediately (IDBFS has already read back the local save)
  function onPreRun(Module) {
    installFSHook(Module);
    hydrateNow();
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
      headers: { 'Content-Type': 'application/json', 'If-Match': revision[target] },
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
