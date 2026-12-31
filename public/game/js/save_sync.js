/*
 * save_sync.js — save flushing (in-memory FS → IndexedDB).
 *
 * love.js keeps love.filesystem reads/writes in an in-memory FS and only writes back via FS.syncfs(false)
 * to IndexedDB. love.js itself only flushes on beforeunload; the fnOS app window is an iframe, and when it closes
 * the iframe is removed directly and only pagehide fires (observed), so saves never flushed — every re-entry started fresh.
 *
 * This module handles:
 *   1. Whenever the game writes/deletes a save file (web_patches.lua → run.js fs-dirty bridge → notify()),
 *      coalesce the batch and flush immediately;
 *   2. On pagehide or when the page goes to the background, flush again right away if data is pending;
 *   3. If a flush fails, keep the pending flag and retry.
 * The love.js patch (tools/patch_lovejs.py) also flips its 10-second timer to flush as a fallback.
 */
(function () {
  // One save writes settings/profile/save and friends back-to-back in the same call, so coalesce them into
  // one flush; the shorter the delay, the smaller the window where closing right after saving loses data
  var DEBOUNCE_MS = 50;
  var RETRY_MS = 2000;
  var RETRY_MAX = 5;

  var pending = false; // Writes not yet flushed
  var timer = 0;       // Debounce / retry timer
  var inFlight = false;
  var failures = 0;
  var fallbackWarned = false;
  var stats = { flushed: 0, failed: 0, lastError: '' }; // For diagnostics / acceptance checks

  function schedule(ms, reason) {
    if (!timer) timer = setTimeout(function () { timer = 0; flush(reason); }, ms);
  }

  // Call love.js's flush. The patched love.min.js exports Module.FS, giving us a callback;
  // without the patch, fall back to dispatching a synthetic beforeunload — love.js does syncfs(false) there too.
  function requestSync(done) {
    var M = window.Module;
    if (M && M.FS && M.FS.syncfs) {
      M.FS.syncfs(false, done);
      return;
    }
    if (!fallbackWarned) {
      fallbackWarned = true;
      console.warn('[save] love.min.js does not export Module.FS (run tools/patch_lovejs.py); falling back to a synthetic beforeunload to trigger the flush');
    }
    window.dispatchEvent(new Event('beforeunload'));
    done(null);
  }

  function onFailed(reason, err) {
    pending = true;
    failures++;
    stats.failed++;
    stats.lastError = String((err && err.message) || err);
    console.error('[save] failed to flush save to IndexedDB (' + reason + '): ' + stats.lastError);
    if (failures <= RETRY_MAX) schedule(RETRY_MS, 'retry');
  }

  function flush(reason) {
    if (timer) {
      clearTimeout(timer);
      timer = 0;
    }
    if (!pending || inFlight) return false;
    pending = false;
    inFlight = true;
    try {
      requestSync(function (err) {
        inFlight = false;
        if (err) {
          onFailed(reason, err);
          return;
        }
        failures = 0;
        stats.flushed++;
        if (pending) schedule(DEBOUNCE_MS, 'follow-up'); // New writes arrived during the flush
      });
    } catch (e) {
      inFlight = false;
      onFailed(reason, e);
    }
    return true;
  }

  function notify() {
    pending = true;
    schedule(DEBOUNCE_MS, 'debounce');
  }

  window.addEventListener('pagehide', function () { flush('pagehide'); });
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden') flush('hidden');
  });

  window.BalatroSave = { notify: notify, flush: flush, stats: stats };
})();
