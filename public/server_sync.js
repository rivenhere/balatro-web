/*
 * server_sync.js — 本地服务器（自建 / 自部署服务器）存档同步。
 *
 * 做法参考 panda-995/balatro-nas 仓库（v0.2 简化版，整份共享存档，不带登录/uid）：
 *   1. 页面启动时先探测同源 /api/local/status；探测到本地服务器就 GET /api/local/save
 *      读取共享存档快照（带 ETag）。没有本地服务器（如纯静态站）时整个模块不启用。
 *   2. love.js 挂载 IDBFS 并读回浏览器本地存档之后、Lua 读取存档之前（syncfs(true) 回调），
 *      把服务器快照整体写进内存 FS，游戏一启动看到的就是服务器存档。
 *      服务器还没有存档（空快照）时保留本机存档，启动后自动把本机存档传上去。
 *   3. 游戏每写/删一个存档文件，web_patches.lua 发 web-balatro:fs-dirty 桥 → notifyDirty()；
 *      合并同一批写入后把 SAVE_DIR 整个快照 PUT 回 /api/local/save。
 *   4. 乐观锁：PUT 带 If-Match: <ETag>；别的页面先写了服务器就返回 412，停止自动保存并
 *      提示「先导出本页进度，再载入服务器存档」。待确认快照记在 localStorage（journal），
 *      断网/刷新后接着传，不会把没传上去的进度当成旧档覆盖掉。
 */
(function () {
  'use strict';

  var SAVE_DIR = '/home/web_user/love/game';
  var JOURNAL_KEY = 'balatro_local_sync_journal';
  var MAX_BYTES = 8 * 1024 * 1024;
  var REQ_TIMEOUT = 15000;
  var RETRY_MS = 3000;
  var DEBOUNCE_MS = 120;
  var HIDE_MS = 2600;
  var API = (location.pathname || '').replace(/\/[^/]*$/, '').replace(/\/$/, '') + '/api/local';

  var enabled = false;   // 探测到本地服务器
  var ready = false;     // 已读到服务器存档（之后才允许写回）
  var revision = null;   // 服务器当前 ETag
  var confirmed = null;  // 服务器已确认的快照（规范化 JSON 字符串）
  var attempt = null;    // 正在提交 / 待提交的快照
  var remoteFiles = null;
  var journal = null;    // 上次没确认的待传快照（localStorage）
  var mode = 'idle';     // hydrate（服务器有档，覆盖本机）| seed（服务器空，上传本机）
                         // | pending（journal 里有待传快照）| conflict | nosync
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

  // ---------- 快照编解码 ----------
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
  // 规范化快照：键排序后序列化，保证同一份文件集合永远得到同一字符串（与 ETag 语义一致）
  function canonical(files) {
    var keys = Object.keys(files).sort();
    var out = {};
    for (var i = 0; i < keys.length; i++) out[keys[i]] = files[keys[i]];
    return JSON.stringify({ version: 1, files: out });
  }
  function parseSave(text) {
    try {
      var obj = JSON.parse(text);
      if (!obj || obj.version !== 1 || !obj.files || typeof obj.files !== 'object') return null;
      var keys = Object.keys(obj.files);
      for (var i = 0; i < keys.length; i++) {
        if (typeof obj.files[keys[i]] !== 'string') return null;
      }
      return obj.files;
    } catch (e) { return null; }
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
  function snapshot() { return canonical(readFilesFromFS()); }

  function applyFiles(files) {
    var FS = window.Module && Module.FS;
    if (!FS) throw new Error('FS not ready');
    var keys = Object.keys(files);
    // 先整体校验路径，任一项不合法就放弃，避免留下半套存档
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

  // ---------- journal（localStorage 里未确认的快照）----------
  function readJournal() {
    try {
      var raw = localStorage.getItem(JOURNAL_KEY);
      if (!raw) return null;
      var entry = JSON.parse(raw);
      if (entry && typeof entry.base === 'string' && typeof entry.attempt === 'string' &&
          typeof entry.latest === 'string' && /^"[0-9a-f]{64}"$/.test(entry.base)) {
        return entry;
      }
    } catch (e) { }
    return null;
  }
  function writeJournal(entry) {
    try {
      if (entry) localStorage.setItem(JOURNAL_KEY, JSON.stringify(entry));
      else localStorage.removeItem(JOURNAL_KEY);
    } catch (e) { }
  }
  function recordJournal() {
    if (!enabled || !ready) return;
    var latest;
    try { latest = snapshot(); } catch (e) { return; }
    if (attempt === null && latest === confirmed) { writeJournal(null); return; }
    if (attempt === null) attempt = latest;
    writeJournal({ base: revision, attempt: attempt, latest: latest });
  }

  // ---------- 状态提示（左下角小面板，仅检测到本地服务器时显示）----------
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
      writeJournal(null); // 放弃本页未同步的进度（用户已按提示先导出），重新载入服务器存档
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

  // ---------- 启动前：探测 + 读服务器存档 ----------
  function decideMode() {
    if (journal && journal.latest !== confirmed) {
      if (journal.base === revision) { attempt = journal.attempt; mode = 'pending'; }
      else if (journal.attempt === confirmed) { attempt = journal.attempt; mode = 'pending'; }
      else { mode = 'conflict'; }
      return;
    }
    if (journal) writeJournal(null);
    mode = Object.keys(remoteFiles).length === 0 ? 'seed' : 'hydrate';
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
            var et = res.headers.get('ETag');
            if (!res.ok || !et) throw new Error('HTTP ' + res.status);
            return res.text().then(function (text) {
              var files = parseSave(text);
              if (!files) throw new Error('bad save payload');
              revision = et;
              confirmed = canonical(files);
              remoteFiles = files;
              ready = true;
              journal = readJournal();
              decideMode();
              log('server save ready (mode=' + mode + ', ' + Object.keys(files).length + ' files)');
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

  // ---------- 启动时水合：love.js 在 preRun 之前已经读完本地 IDB 存档（IDBFS populate），
  // 此时 Lua 还没启动，把服务器存档整体覆盖进内存 FS 即可让游戏一启动就读到服务器存档。
  // （另保留 syncfs(true) 钩子：若某次运行 populate 晚于 preRun，则在 populate 回调里再覆盖一次。）
  function hydrateNow() {
    if (hydrated || !enabled || !ready || mode !== 'hydrate') return;
    try {
      applyFiles(remoteFiles);
      hydrated = true;
      persistPending = true;
      log('hydrated server save (' + Object.keys(remoteFiles).length + ' files)');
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

  // run.js 的 Module.preRun 调用：安装钩子并立刻水合（此时 IDBFS 已读回本地存档）
  function onPreRun(Module) {
    installFSHook(Module);
    hydrateNow();
  }

  // run.js 的 Module.onRuntimeInitialized 调用：运行时已初始化、Lua 即将启动
  function onRuntimeReady() {
    if (!enabled) return;
    if (persistPending) {
      persistPending = false;
      // 水合后的存档写回本地 IDB（走 save_sync.js 的防抖写回，避免并发 syncfs）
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
      changed(); // 服务器还没有存档：把本机存档（若有）传上去
    } else if (mode === 'pending') {
      render('pending');
      changed(); // 接着提交 journal 里待传的快照
    }
  }

  // ---------- 运行期：存档有变化 → 合并快照 → PUT ----------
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
    try { latest = snapshot(); } catch (e) { console.error('[server-sync] snapshot failed', e); return; }
    if (attempt === null && latest === confirmed) {
      writeJournal(null);
      if (state.kind === 'saving' || state.kind === 'pending') render('saved');
      return;
    }
    if (attempt === null) attempt = latest;
    recordJournal();
    var body = attempt;
    if (body.length > MAX_BYTES) {
      blocked = true;
      render('tooBig', { button: true });
      return;
    }
    running = true;
    render('saving');
    fetch(API + '/save', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'If-Match': revision },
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
      revision = next;
      confirmed = body;
      attempt = null;
      var cur = snapshot();
      if (cur === confirmed) {
        writeJournal(null);
        running = false;
        render('saved');
      } else {
        recordJournal(); // 提交期间又有新变化：attempt 设为最新快照，接着传
        running = false;
        flush();
      }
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

  // 本地导入（备份文件 / ATB 存档）后页面会刷新：先把导入结果记进 journal，
  // 下次启动按 pending 模式传给服务器，而不是被服务器旧档覆盖。
  function markLocalReplacement() {
    if (!enabled || !ready || blocked) return;
    try {
      var snap = snapshot();
      attempt = snap;
      writeJournal({ base: revision, attempt: snap, latest: snap });
      log('local import marked for upload');
    } catch (e) { console.warn('[server-sync] markLocalReplacement failed', e); }
  }

  window.BalatroServerSync = {
    prepare: prepare,
    onPreRun: onPreRun,
    onRuntimeReady: onRuntimeReady,
    notifyDirty: notifyDirty,
    markLocalReplacement: markLocalReplacement,
    isEnabled: function () { return enabled; },
    isActive: function () { return enabled && ready && !blocked; },
  };
})();
