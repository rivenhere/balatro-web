/*
 * idb-patch.js — side-effect module (import once): IndexedDB namespace prefix + Date-safe record writes.
 */
// Prefix the runtime's IndexedDB databases to avoid collisions with other apps.
// Language-neutral prefix: the game supports multiple UI languages; the old _zh_ suffix was a localization-era leftover and no longer means anything.
var PREFIX = 'Balatro_1.0.1o_';
var originalOpen = indexedDB.open.bind(indexedDB);
var originalDeleteDatabase = indexedDB.deleteDatabase.bind(indexedDB);
indexedDB.open = function (name, version) {
  var prefixed = PREFIX + name;
  return version !== undefined
    ? originalOpen(prefixed, version)
    : originalOpen(prefixed);
};
indexedDB.deleteDatabase = function (name) {
  return originalDeleteDatabase(PREFIX + name);
};

// IndexedDB timestamp compatibility: in some environments (Chrome with extensions/policies, observed)
// structured cloning of Date is broken — a new Date() stored in IndexedDB reads back as {}.
// Emscripten IDBFS stores every record with a Date timestamp and indexes that field; once Date breaks, the index
// is empty and populate() reads back no saves on boot (saves work in-game but reset on refresh;
// (saves imported from a backup file are lost too). Here, on put, IDBFS records (objects with a Date timestamp) have
// their timestamp downgraded to milliseconds; IDBFS compares timestamps and sets utime in milliseconds,
(function () {
  if (typeof IDBObjectStore === 'undefined' || !IDBObjectStore.prototype) return;
  var origPut = IDBObjectStore.prototype.put;
  if (!origPut || origPut.__balDateFix) return;
  function fixValue(v) {
    if (!v || typeof v !== 'object' || !(v.timestamp instanceof Date)) return v;
    var o = {};
    for (var k in v) {
      if (Object.prototype.hasOwnProperty.call(v, k)) o[k] = v[k];
    }
    o.timestamp = v.timestamp.getTime();
    return o;
  }
  var patched = function (value) {
    var args = Array.prototype.slice.call(arguments);
    args[0] = fixValue(args[0]);
    return origPut.apply(this, args);
  };
  patched.__balDateFix = true;
  IDBObjectStore.prototype.put = patched;
})();
