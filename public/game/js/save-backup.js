/*
 * save-backup.js — export / import browser saves as a JSON backup file.
 * Game saves live in the Emscripten in-memory FS at /home/web_user/love/game and are flushed by save_sync.js
 * to browser IndexedDB. With the local server connected they are also synced per slot via server_sync.js;
 * export/import still works as a manual backup. Switching browsers or clearing data loses them — so
 * provide file-level export/import for players to back up and migrate.
 */
import { t, esc, uiRoot, showOnlineDialog } from './core.js';
import { getLbName, LB_LOCAL_BASE } from './player.js';

var SAVE_DIR = '/home/web_user/love/game';
var SAVE_MAGIC = 'balatro-web-save';
var API = LB_LOCAL_BASE + '/api/local';
var EMPTY_SNAPSHOT = JSON.stringify({ version: 1, files: {} });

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
function readSaveFiles() {
  var FS = window.Module && Module.FS;
  if (!FS || !FS.analyzePath(SAVE_DIR).exists) return {};
  var out = {};
  (function walk(dir) {
    FS.readdir(dir).forEach(function (name) {
      if (name === '.' || name === '..') return;
      var full = dir.replace(/\/$/, '') + '/' + name;
      if (FS.isDir(FS.stat(full).mode)) walk(full);
      else out[full] = FS.readFile(full);
    });
  })(SAVE_DIR);
  return out;
}
function buildSaveBackup() {
  var files = readSaveFiles();
  var payload = {
    magic: SAVE_MAGIC, version: 1,
    exportedAt: new Date().toISOString(), name: getLbName(), files: {}
  };
  Object.keys(files).forEach(function (p) { payload.files[p] = bytesToBase64(files[p]); });
  return payload;
}
function setSaveState(text, kind) {
  var el = document.getElementById('save-state');
  if (!el) return;
  el.textContent = text;
  el.className = 'save-state' + (kind ? ' ' + kind : '');
}
function exportSave() {
  try {
    if (window.BalatroSave) window.BalatroSave.flush();
    var payload = buildSaveBackup();
    var paths = Object.keys(payload.files);
    if (!paths.length) { setSaveState(t('save.noFiles'), 'err'); return; }
    var blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
    var url = URL.createObjectURL(blob);
    var d = new Date();
    var stamp = d.getFullYear() + ('0' + (d.getMonth() + 1)).slice(-2) + ('0' + d.getDate()).slice(-2) +
      '-' + ('0' + d.getHours()).slice(-2) + ('0' + d.getMinutes()).slice(-2);
    var a = document.createElement('a');
    a.href = url;
    a.download = 'balatro-save-' + stamp + '.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    setSaveState(t('save.exportOk', { n: paths.length }), 'ok');
  } catch (e) {
    setSaveState(t('save.exportFail') + (e && e.message ? e.message : String(e)), 'err');
  }
}
function applySaveBackup(text) {
  var payload;
  try { payload = JSON.parse(text); } catch (e) { setSaveState(t('save.badJson'), 'err'); return false; }
  if (!payload || payload.magic !== SAVE_MAGIC || !payload.files || typeof payload.files !== 'object') {
    setSaveState(t('save.notBackup'), 'err'); return false;
  }
  var FS = window.Module && Module.FS;
  if (!FS) { setSaveState(t('save.fsNotReady'), 'err'); return false; }
  try {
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
    var count = 0;
    Object.keys(payload.files).forEach(function (p) {
      if (p.indexOf(SAVE_DIR + '/') !== 0) throw new Error(t('save.illegalPath') + p);
      if (typeof payload.files[p] !== 'string') throw new Error(t('save.corruptFile') + p);
      FS.mkdirTree(p.slice(0, p.lastIndexOf('/')));
      FS.writeFile(p, base64ToBytes(payload.files[p]));
      count++;
    });
    // With a local server, mark the import as pending upload so the reload sends it to the server
    // instead of being overwritten by the old server save
    if (window.BalatroServerSync) window.BalatroServerSync.markLocalReplacement();
    // Hand off to save_sync.js's debounced flush to avoid racing the pagehide write-back on reload
    if (window.BalatroSave) window.BalatroSave.notify();
    setSaveState(t('save.importOk', { n: count }), 'ok');
    setTimeout(function () { location.reload(); }, 800);
    return true;
  } catch (e) {
    setSaveState(t('save.importFail') + (e && e.message ? e.message : String(e)), 'err');
    return false;
  }
}
function confirmImportSave(text) {
  showOnlineDialog(t('save.importTitle'),
    t('save.importDesc'),
    [
      { label: t('save.importConfirm'), onClick: function () { applySaveBackup(text); } },
      { label: t('common.cancel'), onClick: null }
    ]);
}

// ---------- Slot view: what is stored per slot on the server, with per-slot export / clear ----------
var SLOT_LABELS = {
  0: 'save.slotShared',
  1: 'save.slotP1',
  2: 'save.slotP2',
  3: 'save.slotP3'
};

function slotMetaText(slot) {
  var parts = [];
  if (slot.files && Object.keys(slot.files).length) {
    parts.push(t('save.slotFiles', { n: Object.keys(slot.files).length }));
  } else {
    parts.push(t('save.slotEmpty'));
  }
  if (slot.updated_at) {
    var when = slot.updated_at.replace('T', ' ').replace(/\..*$/, '').replace(/Z$/, ' UTC');
    parts.push(when + (slot.device_id ? ' · ' + esc(slot.device_id) : ''));
  } else {
    parts.push(t('save.slotNever'));
  }
  return parts.join(' · ');
}

function renderSlots(slots) {
  var wrap = document.getElementById('save-slots');
  if (!wrap) return;
  var html = '<div class="save-slots-title">' + t('save.slotsTitle') + '</div>';
  [0, 1, 2, 3].forEach(function (n) {
    var slot = slots[String(n)] || {};
    html +=
      '<div class="save-slot-row">' +
        '<div class="save-slot-info">' +
          '<div class="save-slot-name">' + t(SLOT_LABELS[n]) + '</div>' +
          '<div class="save-slot-meta">' + slotMetaText(slot) + '</div>' +
        '</div>' +
        '<div class="save-slot-actions">' +
          '<button type="button" class="save-slot-btn" data-slot-export="' + n + '">' + t('save.slotExport') + '</button>' +
          '<button type="button" class="save-slot-btn warn" data-slot-clear="' + n + '">' + t('save.slotClear') + '</button>' +
        '</div>' +
      '</div>';
  });
  wrap.innerHTML = html;
  wrap.querySelectorAll('[data-slot-export]').forEach(function (btn) {
    btn.addEventListener('click', function () { exportSlot(btn.getAttribute('data-slot-export'), slots); });
  });
  wrap.querySelectorAll('[data-slot-clear]').forEach(function (btn) {
    btn.addEventListener('click', function () { confirmClearSlot(btn.getAttribute('data-slot-clear')); });
  });
}

function loadSlots() {
  var wrap = document.getElementById('save-slots');
  if (!wrap) return;
  var active = window.BalatroServerSync && window.BalatroServerSync.isActive();
  wrap.hidden = !active;
  if (!active) return;
  fetch(API + '/save', { cache: 'no-store' })
    .then(function (res) { return res.ok ? res.json() : null; })
    .then(function (data) {
      if (!data || data.version !== 2 || !data.slots) {
        wrap.innerHTML = '<div class="save-slots-title save-slots-fail">' + t('save.slotFail') + '</div>';
        return;
      }
      renderSlots(data.slots);
    })
    .catch(function () {
      wrap.innerHTML = '<div class="save-slots-title save-slots-fail">' + t('save.slotFail') + '</div>';
    });
}

function exportSlot(slotNo, slots) {
  try {
    var slot = slots[String(slotNo)];
    if (!slot) return;
    var prefix = slotNo === '0' ? '' : slotNo + '/';
    var files = {};
    Object.keys(slot.files || {}).forEach(function (key) { files[prefix + key] = slot.files[key]; });
    if (!Object.keys(files).length) { setSaveState(t('save.slotEmpty'), 'err'); return; }
    var payload = {
      magic: SAVE_MAGIC, version: 1,
      exportedAt: new Date().toISOString(), name: getLbName(), slot: Number(slotNo), files: files
    };
    var blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = 'balatro-save-slot' + slotNo + '.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    setSaveState(t('save.exportOk', { n: Object.keys(files).length }), 'ok');
  } catch (e) {
    setSaveState(t('save.slotFail') + (e && e.message ? e.message : String(e)), 'err');
  }
}

// Clear one slot everywhere: delete its files from the local FS, flush IndexedDB, and let
// server_sync push the now-empty snapshot to the server (the game also sees an empty profile).
function clearSlotLocal(slotNo) {
  var FS = window.Module && Module.FS;
  if (!FS || !FS.analyzePath(SAVE_DIR).exists) return 0;
  var dir = slotNo === '0' ? SAVE_DIR : SAVE_DIR + '/' + slotNo;
  if (!FS.analyzePath(dir).exists) return 0;
  var count = 0;
  (function clear(path) {
    FS.readdir(path).forEach(function (name) {
      if (name === '.' || name === '..') return;
      var full = path.replace(/\/$/, '') + '/' + name;
      if (FS.isDir(FS.stat(full).mode)) { clear(full); FS.rmdir(full); }
      else { FS.unlink(full); count++; }
    });
  })(dir);
  if (slotNo !== '0' && FS.analyzePath(dir).exists) FS.rmdir(dir);
  return count;
}

function confirmClearSlot(slotNo) {
  showOnlineDialog(t('save.slotClearTitle'),
    t(SLOT_LABELS[slotNo]) + ' · ' + t('save.slotClearWarn'),
    [
      { label: t('save.slotClearConfirm'), onClick: function () { doClearSlot(slotNo); } },
      { label: t('common.cancel'), onClick: null }
    ]);
}

function doClearSlot(slotNo) {
  try {
    var removed = clearSlotLocal(slotNo);
    if (window.BalatroSave) window.BalatroSave.notify();
    if (removed > 0 && window.BalatroServerSync) window.BalatroServerSync.notifyDirty();
    setSaveState(t('save.slotCleared'), 'ok');
    setTimeout(loadSlots, 1200); // give server_sync a moment to push the empty snapshot
  } catch (e) {
    setSaveState(t('save.slotFail') + (e && e.message ? e.message : String(e)), 'err');
  }
}
function ensureSaveUI() {
  if (document.getElementById('save-backdrop')) return;
  var backdrop = document.createElement('div');
  backdrop.id = 'save-backdrop';
  backdrop.innerHTML =
    '<div class="lb-frame"><div class="lb-panel">' +
      '<div class="lb-ptitle">' + t('save.title') + '</div>' +
      '<div class="lb-privacy-text">' +
        ((window.BalatroServerSync && window.BalatroServerSync.isActive())
          ? t('save.serverDesc')
          : t('save.desc1') + t('save.desc2')) +
      '</div>' +
      '<div id="save-state" class="save-state"></div>' +
      '<div id="save-slots" hidden></div>' +
      '<div id="save-btns">' +
        '<button id="save-export">' + t('save.export') + '</button>' +
        '<button id="save-import">' + t('save.import') + '</button>' +
      '</div>' +
      '<input type="file" id="save-file" accept=".json,.balatrosave,application/json" hidden>' +
      '<button id="save-back">' + t('common.back') + '</button>' +
    '</div></div>';
  uiRoot().appendChild(backdrop);
  backdrop.addEventListener('pointerdown', function (e) { backdrop._pressOnSelf = e.target === backdrop; });
  backdrop.addEventListener('click', function (e) { if (e.target === backdrop && backdrop._pressOnSelf && document.elementFromPoint(e.clientX, e.clientY) === backdrop) hideSave(); });
  document.getElementById('save-back').addEventListener('click', hideSave);
  document.getElementById('save-export').addEventListener('click', exportSave);
  var fileEl = document.getElementById('save-file');
  document.getElementById('save-import').addEventListener('click', function () { fileEl.value = ''; fileEl.click(); });
  fileEl.addEventListener('change', function () {
    var f = fileEl.files && fileEl.files[0];
    if (!f) return;
    var reader = new FileReader();
    reader.onload = function () { confirmImportSave(String(reader.result)); };
    reader.onerror = function () { setSaveState(t('save.readFail'), 'err'); };
    reader.readAsText(f);
  });
}
export function openSave() { ensureSaveUI(); document.getElementById('save-backdrop').classList.add('show'); loadSlots(); }
export function hideSave() { var bd = document.getElementById('save-backdrop'); if (bd) bd.classList.remove('show'); }
window.__balSaveBackup = buildSaveBackup; // Acceptance hook
window.__balSaveImport = applySaveBackup; // Acceptance hook
