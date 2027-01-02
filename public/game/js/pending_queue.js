/*
 * pending_queue.js — client-side pending upload list for leaderboard submissions.
 *
 * Only transient failures (network error, 429 rate limit, 5xx) are kept; permanent
 * rejections (bad request, cheat profile) are dropped. Stored in localStorage under a
 * dedicated key, capped at 200 items / 1 MiB (FIFO), with no time expiry so a player
 * away for a week still gets their runs uploaded on return.
 *
 * Two targets exist on the self-hosted build: the local board (same server, session
 * cookie applies) and the opted-in public online board. Each queued item remembers its
 * target; identity fields (cid / name / synced_at) are stripped before storing and are
 * filled with the current player's identity at replay time.
 */
(function () {
  'use strict';
  var KEY = 'balatro_lb_pending';
  var MAX_ITEMS = 200;
  var MAX_BYTES = 1024 * 1024;
  var IDENTITY_FIELDS = ['cid', 'name', 'synced_at'];
  var KINDS = ['leaderboard', 'progress'];
  var TARGETS = ['local', 'online'];
  var REPLAY_DELAY_MS = 250;
  var flushing = false;

  function valid(item) {
    return item && typeof item === 'object' &&
      KINDS.indexOf(item.kind) >= 0 && TARGETS.indexOf(item.target) >= 0 &&
      item.payload && typeof item.payload === 'object';
  }

  function read() {
    try {
      var raw = localStorage.getItem(KEY);
      if (!raw) return [];
      var arr = JSON.parse(raw);
      if (!Array.isArray(arr)) return [];
      return arr.filter(valid);
    } catch (e) { return []; }
  }

  function write(items) {
    try {
      var out = [];
      var bytes = 2; // '[]'
      for (var i = items.length - 1; i >= 0; i--) {
        var s = JSON.stringify(items[i]);
        if (out.length >= MAX_ITEMS || bytes + s.length + 1 > MAX_BYTES) break;
        out.unshift(items[i]);
        bytes += s.length + 1;
      }
      localStorage.setItem(KEY, JSON.stringify(out));
      return out.length;
    } catch (e) { return 0; }
  }

  function strip(payload) {
    var out = {};
    Object.keys(payload).forEach(function (k) {
      if (IDENTITY_FIELDS.indexOf(k) < 0) out[k] = payload[k];
    });
    return out;
  }

  function fingerprint(item) {
    return item.target + ':' + item.kind + ':' + JSON.stringify(item.payload);
  }

  function add(kind, payload, target) {
    if (KINDS.indexOf(kind) < 0 || TARGETS.indexOf(target) < 0) return false;
    var item = { kind: kind, target: target, payload: strip(payload), ts: Date.now() };
    var items = read();
    var fp = fingerprint(item);
    if (items.some(function (it) { return fingerprint(it) === fp; })) return false;
    items.push(item);
    write(items);
    return true;
  }

  function sleep(ms) {
    return new Promise(function (resolve) { setTimeout(resolve, ms); });
  }

  /**
   * Replay queued items one by one with the current player's identity; stop on 429 to
   * avoid hammering. opts = { targets: { local: {kind: url}, online: {kind: url} },
   * getIdentity: () => ({ cid, name }) }. Returns the number of dropped (delivered or
   * permanently rejected) items.
   */
  async function flush(opts) {
    if (flushing || !opts || !opts.targets) return 0;
    var items = read();
    if (!items.length) return 0;
    flushing = true;
    var sent = 0;
    try {
      for (var i = 0; i < items.length; i++) {
        var it = items[i];
        var cfg = opts.targets[it.target];
        var endpoint = cfg && cfg[it.kind];
        if (!endpoint) continue; // target not configured right now: keep queued
        var identity = opts.getIdentity ? opts.getIdentity() : {};
        var body = Object.assign({}, it.payload, { cid: identity.cid, name: identity.name });
        var status = 0;
        var ok = false;
        try {
          var r = await fetch(endpoint, {
            method: 'POST',
            headers: it.target === 'local' ? { 'Content-Type': 'application/json' } : {},
            body: JSON.stringify(body),
          });
          status = r.status;
          var res = await r.json().catch(function () { return null; });
          ok = r.ok && (!res || res.ok !== false);
        } catch (e) { status = 0; }
        if (ok || (status >= 400 && status < 500 && status !== 429)) {
          // Success or permanent rejection: drop from queue.
          var rest = read().filter(function (x) { return fingerprint(x) !== fingerprint(it); });
          write(rest);
          sent++;
        } else {
          // Network error / 429 / 5xx: keep the item, pause on 429.
          if (status === 429) break;
          await sleep(REPLAY_DELAY_MS);
        }
      }
    } finally {
      flushing = false;
    }
    return sent;
  }

  window.BalatroPendingQueue = {
    add: add,
    read: read,
    flush: flush,
    MAX_ITEMS: MAX_ITEMS,
    MAX_BYTES: MAX_BYTES,
  };
})();
