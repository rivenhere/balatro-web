/*
 * run.js — Balatro 网页版加载器。
 *
 * 基于 W0W53R/web-balatro 的 runVersion.js（MIT License, Copyright (c) 2025 W0W53R）
 * 与 2dengine/love.js 的 player.js（MIT License, Copyright (c) 2022 2dengine LLC）
 * 精简而成：单版本、本地 game.love，无在线下载与版本选择。
 */
(function () {
  // 页面端 DOM 弹窗文案统一走 ui_lang.js（不属于 game.love 的界面）
  function t(key, vars) { return window.BalatroUI ? BalatroUI.t(key, vars) : key; }
  var canvas = document.getElementById('canvas');
  var spinner = document.getElementById('spinner');

  function fail(msg) {
    console.error(msg);
    loadInfoHide();
    canvas.style.display = 'none';
    spinner.className = 'error';
    spinner.textContent = msg;
  }

  // 捕获控制台错误（love.js 运行时与 SDL 的日志走 console.error）
  var consoleLog = [];
  window.__consoleLog = consoleLog; // 调试：验收脚本可读取
  window.__getLbNameForTest = getLbName; // 验收钩子
  window.__balSubmit = submitScore; // 验收钩子
  function record(kind, args) {
    try {
      var line = '[' + kind + '] ';
      for (var i = 0; i < args.length; i++) {
        var a = args[i];
        line += (typeof a === 'string') ? a : (function () { try { return JSON.stringify(a); } catch (e) { return String(a); } })();
        if (i < args.length - 1) line += ' ';
      }
      consoleLog.push(line);
      if (consoleLog.length > 2000) consoleLog.shift();
    } catch (e) { }
  }
  var _origError = console.error, _origWarn = console.warn, _origLog = console.log;
  console.error = function () { record('error', arguments); return _origError.apply(console, arguments); };
  console.warn = function () { record('warn', arguments); return _origWarn.apply(console, arguments); };
  console.log = function () { record('log', arguments); return _origLog.apply(console, arguments); };

  function dumpLog() {
    return consoleLog.slice(-14).join('\n') || '(无日志)';
  }

  // love.js 的 Exception.cpp 补丁会给【每个】C++ love::Exception 弹 alert，包括
  // 「Could not open file xxx (not found)」这类被 Lua 正常处理、游戏继续运行的异常。
  // 因此只记录日志，不中断游戏；真正的 Lua 错误由 love.errhand 在画面内显示。
  // 仅当游戏尚未完成启动时才视为致命错误。
  window.alert = function (msg) {
    record('alert', [msg]);
    console.error('[alert]', msg);
    if (!(window.Module && window.Module.calledRun)) {
      fail(t('common.errGame') + msg + '\n\n' + t('common.errTail') + '\n' + dumpLog());
    }
  };

  window.onerror = function (msg) {
    fail(t('common.errScript') + msg + '\n\n' + t('common.errTail') + '\n' + dumpLog());
    return true;
  };

  // 自有 DOM 弹窗统一挂载层：手机竖屏旋转时整层随画布同转（黄金矿工 #container
  // 同思路——CSS transform 使内部 position:fixed 相对本层定位，弹窗从而跟随旋转）。
  // 桌面/横屏本层无 transform，行为与直接挂 body 完全一致。
  // 本层 pointer-events:none（不挡画布点击），弹窗显示时各自恢复交互；
  // #dbg 诊断浮层仍挂 body（保持屏幕方向，方便竖屏握持下查看）。
  function uiRoot() {
    var root = document.getElementById('rot-root');
    if (!root) {
      root = document.createElement('div');
      root.id = 'rot-root';
      if (canvas.classList.contains('rot90')) root.classList.add('rot90');
      document.body.appendChild(root);
    }
    return root;
  }

  // 给运行时的 IndexedDB 数据库加前缀，避免与其他应用混用。
  // 语言中立前缀：游戏已支持六语切换，早期 _zh_ 后缀只是汉化期遗留，不再代表语言。
  var GAME_VER = '1140826c60';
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

  // IndexedDB 时间戳兼容：部分环境（实测装了扩展/策略的 Chrome）对 Date 的结构化克隆失效，
  // new Date() 存进 IndexedDB 读出来会变成空对象 {}。Emscripten IDBFS 的每条记录都用 Date 作
  // timestamp 并建了 timestamp 索引：Date 一旦坏掉，索引为空，每次启动 populate 读不回任何存档
  // （表现为游戏内能存、刷新即归零，导入的 ATB 存档也留不住）。
  // 这里只在 put 时把 IDBFS 记录（带 Date 型 timestamp 的对象）的时间戳降级为毫秒数字；
  // IDBFS 内部比较大小与 utime 本来就按毫秒数字工作，索引键也重新成为合法数字键。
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

  /**
   * love.js 的剪贴板封闭在 wasm 内部，游戏通过 openURL（window.open）发请求，
   * 页面负责读写浏览器剪贴板并写回 FS 文件。
   * （来自 W0W53R/web-balatro runVersion.js 的 setupClipboardBridge）
   */
  function setupClipboardBridge() {
    var CLIPBOARD_FILE = 'web_clipboard.html'; // emscripten FS 根目录
    var BRIDGE_PREFIX = 'web-balatro:';

    var lastText = '';
    var lastPasteEvent = 0;

    function writeClipboardFile(text) {
      if (typeof text !== 'string') text = lastText;
      lastText = text;
      if (!Module.FS_createDataFile) return;
      try { Module.FS_unlink('/' + CLIPBOARD_FILE); } catch (e) { }
      try {
        Module.FS_createDataFile('/', CLIPBOARD_FILE, new TextEncoder().encode(text), true, true, true);
      } catch (e) {
        console.error('Could not write clipboard file', e);
      }
    }

    function fallbackCopy(text) {
      var active = document.activeElement;
      var area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      try { document.execCommand('copy'); } catch (e) { }
      area.remove();
      if (active && active.focus) active.focus();
    }

    function writeBrowserClipboard(text) {
      writeClipboardFile(text);
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).catch(function () { fallbackCopy(text); });
      } else {
        fallbackCopy(text);
      }
    }

    function readBrowserClipboard() {
      // Ctrl+V 的内容已经通过 paste 事件送进来
      if (Date.now() - lastPasteEvent < 1000 || !(navigator.clipboard && navigator.clipboard.readText)) {
        writeClipboardFile(lastText);
        return;
      }
      navigator.clipboard.readText().then(
        function (text) { writeClipboardFile(text); },
        function () { writeClipboardFile(lastText); }
      );
    }

    // SDL 会取消 Ctrl+V 的 keydown，导致浏览器不触发 paste 事件。
    // 放行浏览器 paste（游戏仍然收到按键）。
    window.addEventListener('keydown', function (event) {
      if ((event.ctrlKey || event.metaKey) && (event.code === 'KeyV' || event.key === 'v' || event.key === 'V')) {
        event.preventDefault = function () { };
      }
    }, true);

    document.addEventListener('paste', function (event) {
      var text = event.clipboardData && event.clipboardData.getData('text/plain');
      if (typeof text === 'string') {
        lastPasteEvent = Date.now();
        writeClipboardFile(text);
      }
      event.preventDefault();
    });

    // 告诉游戏桥已就绪（见 web_patches.lua）。文件系统要等 love.js 启动后才有。
    var markerTimer = setInterval(function () {
      if (!(window.Module && Module.FS_createDataFile && Module.calledRun)) return;
      clearInterval(markerTimer);
      try {
        Module.FS_createDataFile('/', 'web_bridge_ready', new Uint8Array([49]), true, true, true);
      } catch (e) { }
    }, 50);

    window.open = function (url) {
      if (typeof url === 'string' && url.startsWith(BRIDGE_PREFIX)) {
        var body = url.slice(BRIDGE_PREFIX.length);
        var split = body.indexOf(':');
        var command = split === -1 ? body : body.slice(0, split);
        var arg = '';
        try { arg = split === -1 ? '' : decodeURIComponent(body.slice(split + 1)); } catch (e) { }

        if (command === 'debug-mouse') {
          try { (window.__debugMouse = window.__debugMouse || []).push(arg); } catch (e) { }
          return null;
        }
        if (command === 'clipboard-write') writeBrowserClipboard(arg);
        else if (command === 'clipboard-read') readBrowserClipboard();
        else if (command === 'fs-dirty') {
          if (!atbLock) {
            if (window.BalatroSave) window.BalatroSave.notify();
            if (window.BalatroServerSync) window.BalatroServerSync.notifyDirty();
          }
        }
        else if (command === 'lang') { if (window.BalatroUI) BalatroUI.setLang(arg); }
        else if (command === 'leaderboard') { openLeaderboard(); return null; }
        else if (command === 'about') { openAbout(); return null; }
        else if (command === 'lb-sync') { syncStats(arg); return null; }
        else if (command === 'score-submit') { submitScore(arg); return null; }
        return null;
      }
      // 外部链接：直接合成 <a target="_blank"> 锚点导航，不走 window.open——
      // 部分内嵌浏览器（如 ZCode 内嵌页）会「代为打开标签页但仍返回 null」，
      // 若 window.open 失败后再用锚点兜底，同一击会开出两个标签页。
      // 真实点击后的瞬时用户激活仍在窗口内，锚点导航不会被弹窗拦截器拦下。
      try {
        var a = document.createElement('a');
        a.href = url;
        a.target = '_blank';
        a.rel = 'noopener';
        a.style.display = 'none';
        document.body.appendChild(a);
        a.click();
        a.remove();
      } catch (e) { }
      return null;
    };
  }

  // ---------- 排行榜 ----------
  // 在线榜数据源：在线榜服务器（LB_API，默认 https://balatro.025060.xyz）：
  //   GET/POST /api/leaderboard → {ok,top:[...]} / 提交成绩 {ok,rank,...}
  //   GET/POST /api/progress    → {ok,players:[...]} / 同步进度 {ok}
  //   GET /api/name · POST /api/rename · POST /api/leave · POST /api/feedback
  // 本地 PK 榜另由共享本地服务（自建 / 自部署服务器）提供 /api/local/*，
  // 与在线榜互不回退，是否显示取决于探测 /api/local/status 是否可用。
  // 玩家名保存在浏览器 localStorage，随成绩一起上传。

  var LB_API = (function () {
    try { return localStorage.getItem('balatro_lb_api') || 'https://balatro.025060.xyz'; }
    catch (e) { return 'https://balatro.025060.xyz'; }
  })();

  // 本地 PK 榜的前提：页面背后有一个共享的本地榜服务（/api/local/status 返回 {ok:true,local:true}），
  // 而不是数据只存在各自浏览器里。本地接口与页面同目录部署，自动适配子路径：
  //   /app/Balatro/ → /app/Balatro/api/local/*（飞牛应用）
  //   /balatro/     → /balatro/api/local/*（子路径部署时的接口前缀）
  //   /             → /api/local/*（局域网服务器根路径）
  var LB_LOCAL_BASE = (location.pathname || '').replace(/\/[^/]*$/, '').replace(/\/$/, '');
  // 探测本地榜服务是否真的可用（不是靠 URL 猜环境）；成功缓存，失败 10 秒后可重试
  var localBoardPromise = null;
  var localBoardFailAt = 0;
  function getLocalBoardReady() {
    if (localBoardPromise) return localBoardPromise;
    if (Date.now() - localBoardFailAt < 10000) return Promise.resolve(false);
    localBoardPromise = fetch(LB_LOCAL_BASE + '/api/local/status', { cache: 'no-cache' })
      .then(function (r) {
        if (!r.ok) return false;
        return r.json().then(function (res) {
          // 专用状态接口，避免误认其他服务的响应
          return !!(res && res.ok === true && res.local === true);
        });
      })
      .catch(function () { return false; })
      .then(function (ok) {
        if (!ok) { localBoardPromise = null; localBoardFailAt = Date.now(); }
        return ok;
      });
    return localBoardPromise;
  }

  var LB_NAME_KEY = 'balatro_lb_name';
  var LB_ONLINE_KEY = 'balatro_lb_online'; // '1' = 玩家自愿加入在线榜
  function isOnlineJoined() {
    try { return localStorage.getItem(LB_ONLINE_KEY) === '1'; } catch (e) { return false; }
  }
  function setOnlineJoined(v) {
    try { localStorage.setItem(LB_ONLINE_KEY, v ? '1' : '0'); } catch (e) { }
  }

  // 随机名：二字形容 + 二字名词 + 三位数（复刻 3D-Breakout lbRandomName 词库，
  // 3D-Breakout/web/assets/records_v42.js:814-818），如「闪电企鹅357」
  var LB_ADJ = ['闪电', '幻影', '烈焰', '寒冰', '雷霆', '星空', '疾风', '暗影', '彩虹', '机械', '像素', '霓虹'];
  var LB_NOUN = ['企鹅', '猎豹', '雄鹰', '鲨鱼', '火箭', '忍者', '骑士', '幽灵', '老虎', '熊猫', '凤凰', '战狼'];
  function lbRandomName() {
    return LB_ADJ[(Math.random() * LB_ADJ.length) | 0] +
      LB_NOUN[(Math.random() * LB_NOUN.length) | 0] +
      (100 + ((Math.random() * 900) | 0));
  }

  // 设备云 ID（dzk 格式约定，前缀 bal=小丑牌网页版；huarong hr-lb.js deviceCid 同构）：
  // 改名不丢成绩，服务端按 cid 迁移旧条目
  function deviceCid() {
    try {
      var cid = localStorage.getItem('balatro_cid');
      if (!cid) {
        var seg = function () { return Math.floor(Math.random() * 0x10000).toString(16).padStart(4, '0'); };
        cid = 'bal-' + seg() + '-' + seg() + '-' + seg();
        localStorage.setItem('balatro_cid', cid);
      }
      return cid;
    } catch (e) { return ''; }
  }

  function getLbName() {
    try {
      var n = localStorage.getItem(LB_NAME_KEY);
      if (!n) {
        // 首次访问：随机分配默认名并记住
        n = lbRandomName();
        localStorage.setItem(LB_NAME_KEY, n);
      }
      return n;
    } catch (e) { return ''; }
  }

  function setLbName(name) {
    try { localStorage.setItem(LB_NAME_KEY, name); } catch (e) { }
  }

  var lbSeq = 0; // 切榜竞态守卫（进度榜/底注征程共用）
  var cheatProfile = false; // 当前档案用过「解锁全部」：四榜全排除，不上传成绩/进度

  // 作弊档提示条（跟着语言走；applyUiLanguage 重建弹窗时会重新调用 openLeaderboard）
  function updateCheatNote() {
    var el = document.getElementById('lb-cheat-note');
    if (el) {
      el.textContent = t('lb.cheatNote');
      el.hidden = !cheatProfile;
    }
  }

  function ensureLeaderboardUI() {
    if (document.getElementById('lb-backdrop')) return;
    var backdrop = document.createElement('div');
    backdrop.id = 'lb-backdrop';
    // 四个榜单 = 来源（本地 PK / 在线榜）× 内容（底注征程 / 进度榜）
    // 本地 PK 由探测到共享本地榜服务后动态加入；在线榜默认存在但需玩家自愿加入
    var tabsHtml = '<button class="lb-tab active" data-tab="online">' + t('lb.tabOnline') + '</button>';
    backdrop.innerHTML =
      '<div class="lb-frame">' +
        '<div class="lb-panel">' +
          '<div id="lb-tabs">' + tabsHtml + '</div>' +
          '<div id="lb-subtabs">' +
            '<button class="lb-subtab active" data-kind="runs">' + t('lb.subRuns') + '</button>' +
            '<button class="lb-subtab" data-kind="career">' + t('lb.subCareer') + '</button>' +
          '</div>' +
          '<div id="lb-name-row">' +
            '<input id="lb-name" maxlength="7" placeholder="' + t('lb.namePh') + '">' +
            '<button id="lb-rename">' + t('lb.rename') + '</button>' +
            '<button id="lb-privacy">' + t('lb.privacy') + '</button>' +
          '</div>' +
          '<div id="lb-online-row">' +
            '<span id="lb-online-state"></span>' +
            '<button id="lb-online-toggle"></button>' +
          '</div>' +
          '<div class="lb-cheat-note" id="lb-cheat-note" hidden></div>' +
          '<div id="lb-list"></div>' +
          '<div class="lb-mebest" id="lb-me" hidden></div>' +
          '<button id="lb-back">' + t('common.back') + '</button>' +
        '</div>' +
      '</div>';
    uiRoot().appendChild(backdrop);

    backdrop.addEventListener('click', function (e) { if (e.target === backdrop) hideLeaderboard(); });
    document.getElementById('lb-back').addEventListener('click', hideLeaderboard);
    // 改名：改名按钮 / 输入框回车 / 失焦 change 均可触发；7 天冷却只盖服务端受理章
    // （旧版在 rename 404 时也盖章，玩家被本机冷却锁死 7 天——已改：404/离线不盖章）
    function applyRename(inputEl) {
      var oldName = getLbName();
      var newName = (inputEl.value || '').trim();
      if (!newName) { inputEl.value = oldName; return; } // 清空 → 保持原名
      if (newName === oldName) return;
      var week = 7 * 24 * 3600 * 1000;
      var lastRen = 0;
      try { lastRen = Number(localStorage.getItem('balatro_lb_renamed_at')) || 0; } catch (_) { }
      if (Date.now() - lastRen < week) {
        showLbToast(t('lb.renameCooldown', { d: Math.ceil((week - (Date.now() - lastRen)) / 86400000) }));
        inputEl.value = oldName;
        return;
      }
      // 改名先查在线榜服务器是否有同名：有则打回，没有才继续；连不上时按「线上可选」放行本地改名
      function proceedRename() {
        var done = function () {
          try { localStorage.setItem('balatro_lb_renamed_at', String(Date.now())); } catch (_) { }
          setLbName(newName);
          loadLbTab();
          showLbToast(t('lb.renameOk'));
        };
        var prevSub = '';
        try { prevSub = localStorage.getItem('balatro_lb_lastsub') || ''; } catch (_) { }
        if (!prevSub || !deviceCid()) { done(); return; } // 从未上传过：无服务器数据可迁移，直接改
        try {
          fetch(LB_API + '/api/rename', {
            method: 'POST',
            body: JSON.stringify({ cid: deviceCid(), old: prevSub, new: newName })
          }).then(function (r) { return r.json(); }).then(function (j) {
            if (j && j.ok) {
              done();
            } else if (j && j.error === 'rename cooldown') {
              showLbToast(t('lb.renameCooldown', { d: Math.ceil((j.remainMs || 0) / 86400000) }));
              inputEl.value = oldName;
            } else {
              // not found = 旧昵称无服务器数据，无需迁移；其他错误也放行本地改名
              done();
            }
          }).catch(function () {
            done(); // 离线：本地改名生效，下次提交凭 cid 归属
          });
        } catch (_) {
          done();
        }
      }
      try {
        fetch(LB_API + '/api/name?name=' + encodeURIComponent(newName), { cache: 'no-cache' })
          .then(function (r) { return r.json(); })
          .then(function (j) {
            if (j && j.ok && j.exists) {
              showLbToast(t('lb.nameTaken'));
              inputEl.value = oldName;
              return;
            }
            proceedRename();
          })
          .catch(function () { proceedRename(); }); // 在线榜服务器不可达：线上可选，放行本地改名
      } catch (_) {
        proceedRename();
      }
    }
    var nameInput = document.getElementById('lb-name');
    nameInput.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); applyRename(nameInput); }
    });
    document.getElementById('lb-rename').addEventListener('click', function () {
      applyRename(nameInput);
    });
    nameInput.addEventListener('change', function () { applyRename(nameInput); });
    document.getElementById('lb-privacy').addEventListener('click', showPrivacy);
    document.getElementById('lb-online-toggle').addEventListener('click', function () {
      if (isOnlineJoined()) confirmLeaveOnline(); else confirmJoinOnline();
    });
    refreshOnlineRow();
    // 自动刷新：每 10 分钟一次（弹窗开着才刷），替代刷新按钮
    setInterval(function () {
      var bd = document.getElementById('lb-backdrop');
      if (bd && bd.classList.contains('show')) loadLbTab();
    }, 10 * 60 * 1000);
    // 事件委托：动态插入的「本地 PK」主 tab 自动生效
    document.getElementById('lb-tabs').addEventListener('click', function (e) {
      var btn = e.target.closest('.lb-tab');
      if (!btn) return;
      Array.prototype.forEach.call(document.querySelectorAll('.lb-tab'), function (b) {
        b.classList.toggle('active', b === btn);
      });
      refreshOnlineRow();
      loadLbTab();
    });
    document.getElementById('lb-subtabs').addEventListener('click', function (e) {
      var btn = e.target.closest('.lb-subtab');
      if (!btn) return;
      Array.prototype.forEach.call(document.querySelectorAll('.lb-subtab'), function (b) {
        b.classList.toggle('active', b === btn);
      });
      refreshOnlineRow();
      loadLbTab();
    });
  }

  // 探测到共享本地榜服务时才显示「本地 PK」主 tab（首次发现自动切过去）
  function syncLocalTab(ok) {
    var tabs = document.getElementById('lb-tabs');
    if (!tabs) return;
    var btn = tabs.querySelector('.lb-tab[data-tab="local"]');
    if (ok && !btn) {
      btn = document.createElement('button');
      btn.className = 'lb-tab';
      btn.setAttribute('data-tab', 'local');
      btn.textContent = t('lb.tabLocal');
      tabs.insertBefore(btn, tabs.firstChild);
      Array.prototype.forEach.call(tabs.querySelectorAll('.lb-tab'), function (b) {
        b.classList.toggle('active', b === btn);
      });
    } else if (!ok && btn) {
      btn.remove();
      var online = tabs.querySelector('.lb-tab[data-tab="online"]');
      if (online) online.classList.add('active');
    }
    refreshOnlineRow();
  }

  // 来源：local（共享本地榜服务，如自建服务器） / online（自愿加入的公网榜）
  function currentLbTab() {
    var btn = document.querySelector('.lb-tab.active');
    return btn ? btn.getAttribute('data-tab') : 'online';
  }

  // 内容：runs（底注征程） / career（进度榜）
  function currentLbKind() {
    var btn = document.querySelector('.lb-subtab.active');
    return btn ? btn.getAttribute('data-kind') : 'runs';
  }

  function loadLbTab() {
    var src = currentLbTab();
    var kind = currentLbKind();
    if (src === 'online' && !isOnlineJoined()) {
      showOnlineGate(kind);
      return;
    }
    if (kind === 'career') loadCareerBoard(src);
    else if (src === 'local') loadLocalBoard();
    else loadOnlineBoard();
  }

  // 在线榜未加入时：两张在线子页都只显示引导，不请求在线榜服务器
  function showOnlineGate(kind) {
    ++lbSeq;
    var list = document.getElementById('lb-list');
    if (!list) return;
    var meName = getLbName().trim();
    list.innerHTML = '<div class="lb-empty">' + t('lb.gate1') +
      (kind === 'career' ? t('lb.gate2Career') : t('lb.gate2Runs')) + t('lb.gate2Suffix') +
      t('lb.gate3', { join: t('lb.joinOnline') }) + '</div>';
    lbSetMe('', '', meName);
  }

  function refreshOnlineRow() {
    var row = document.getElementById('lb-online-row');
    var st = document.getElementById('lb-online-state');
    var btn = document.getElementById('lb-online-toggle');
    if (!row || !st || !btn) return;
    // 加入/退出开关只属于在线榜，本地 PK 页不显示
    row.hidden = currentLbTab() !== 'online';
    var joined = isOnlineJoined();
    st.textContent = joined ? t('lb.joined') : t('lb.notJoined');
    btn.textContent = joined ? t('lb.leaveOnline') : t('lb.joinOnline');
  }

  // 在线榜加入 / 退出的确认面板（复用排行榜配色；退出时让玩家自己选保留或删除成绩）
  function showOnlineDialog(title, desc, buttons) {
    var bd = document.getElementById('lb-optin-backdrop');
    if (!bd) {
      bd = document.createElement('div');
      bd.id = 'lb-optin-backdrop';
      bd.addEventListener('click', function (e) { if (e.target === bd) bd.classList.remove('show'); });
      uiRoot().appendChild(bd);
    }
    bd.innerHTML = '<div class="lb-frame"><div class="lb-panel">' +
      '<div class="lb-ptitle">' + title + '</div>' +
      '<div class="lb-privacy-text">' + desc + '</div>' +
      '<div id="lb-optin-btns"></div>' +
      '</div></div>';
    var box = bd.querySelector('#lb-optin-btns');
    buttons.forEach(function (b) {
      var el = document.createElement('button');
      el.textContent = b.label;
      el.addEventListener('click', function () {
        bd.classList.remove('show');
        if (b.onClick) b.onClick();
      });
      box.appendChild(el);
    });
    bd.classList.add('show');
  }

  function confirmJoinOnline() {
    showOnlineDialog(t('lb.joinOnline'),
      t('lb.joinDesc'),
      [
        { label: t('lb.joinConfirm'), onClick: function () {
          setOnlineJoined(true);
          refreshOnlineRow();
          showLbToast(t('lb.joinToast'));
          loadLbTab();
        }},
        { label: t('lb.joinLater'), onClick: null }
      ]);
  }

  function confirmLeaveOnline() {
    showOnlineDialog(t('lb.leaveOnline'),
      t('lb.leaveDesc'),
      [
        { label: t('lb.keepScores'), onClick: function () {
          setOnlineJoined(false);
          refreshOnlineRow();
          showLbToast(t('lb.leaveToastKeep'));
          loadLbTab();
        }},
        { label: t('lb.delScores'), onClick: function () {
          // 后端按云 ID 删除在线成绩：POST /api/leave
          fetch(LB_API + '/api/leave', {
            method: 'POST',
            body: JSON.stringify({ cid: deviceCid(), name: getLbName(), deleteScores: true })
          }).then(function (r) { return r.json(); }).then(function (j) {
            setOnlineJoined(false);
            refreshOnlineRow();
            showLbToast(j && j.ok ? t('lb.leaveToastDelOk') : t('lb.leaveToastDelFail'));
            loadLbTab();
          }).catch(function () {
            setOnlineJoined(false);
            refreshOnlineRow();
            showLbToast(t('lb.leaveToastOffline'));
            loadLbTab();
          });
        }},
        { label: t('common.cancel'), onClick: null }
      ]);
  }

  // 语言变化时重建已显示的 DOM 弹窗（游戏内语言菜单经 web-balatro:lang 桥通知）
  function applyUiLanguage() {
    var ids = ['lb-backdrop', 'about-backdrop', 'fb-backdrop', 'privacy-backdrop', 'save-backdrop', 'lb-optin-backdrop'];
    var open = {};
    ids.forEach(function (id) {
      var el = document.getElementById(id);
      if (el) {
        if (el.classList.contains('show')) open[id] = true;
        el.remove();
      }
    });
    if (open['lb-backdrop']) openLeaderboard();
    else if (open['about-backdrop']) openAbout();
    else if (open['fb-backdrop']) showFb();
    else if (open['privacy-backdrop']) showPrivacy();
    else if (open['save-backdrop']) openSave();
  }
  window.addEventListener('balatro-lang-change', applyUiLanguage);

  function hideLeaderboard() {
    var bd = document.getElementById('lb-backdrop');
    if (bd) bd.classList.remove('show');
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  // ---------- 关于弹窗（Discord 图标位）----------
  function ensureAboutUI() {
    if (document.getElementById('about-backdrop')) return;
    var backdrop = document.createElement('div');
    backdrop.id = 'about-backdrop';
    backdrop.innerHTML =
      '<div class="lb-frame">' +
        '<div class="lb-panel">' +
          '<div class="lb-ptitle">' + t('about.title') + '</div>' +
          '<div class="lb-prow"><span class="lb-plabel">' + t('about.version') + '</span>' +
            '<span class="lb-pval">' + t('about.versionVal') + '</span></div>' +
          '<div class="lb-prow"><span class="lb-plabel">' + t('about.original') + '</span>' +
            '<span class="lb-pval">LocalThunk · playbalatro.com</span></div>' +
          '<div class="lb-prow"><span class="lb-plabel">' + t('about.port') + '</span>' +
            '<span class="lb-pval">rivenhere</span></div>' +
          '<button id="about-fb">' + t('about.fb') + '</button>' +
          '<button id="about-save">' + t('about.save') + '</button>' +
          '<button id="about-back">' + t('common.back') + '</button>' +
        '</div>' +
      '</div>';
    uiRoot().appendChild(backdrop);
    backdrop.addEventListener('click', function (e) { if (e.target === backdrop) hideAbout(); });
    document.getElementById('about-back').addEventListener('click', hideAbout);
    document.getElementById('about-fb').addEventListener('click', showFb);
    document.getElementById('about-save').addEventListener('click', function () {
      hideAbout();
      openSave();
    });
  }

  // ---------- 反馈弹窗（反馈直达站长；邮箱必填，渠道标记 src:'balatro'） ----------
  function ensureFbUI() {
    if (document.getElementById('fb-backdrop')) return;
    var backdrop = document.createElement('div');
    backdrop.id = 'fb-backdrop';
    backdrop.innerHTML =
      '<div class="lb-frame">' +
        '<div class="lb-panel">' +
          '<div class="lb-ptitle">' + t('fb.title') + '</div>' +
          '<div class="lb-cid" id="fb-cid-line" hidden>' + t('common.cloudId') + ' <span></span></div>' +
          '<p class="fb-lead">' + t('fb.lead') + '</p>' +
          '<textarea id="fb-msg" maxlength="1000" rows="5" placeholder="' + t('fb.msgPh') + '"></textarea>' +
          '<input type="email" id="fb-contact" maxlength="200" placeholder="' + t('fb.contactPh') + '">' +
          '<div class="fb-actions">' +
            '<button id="fb-send">' + t('fb.send') + '</button>' +
            '<button id="fb-back">' + t('common.back') + '</button>' +
          '</div>' +
          '<span id="fb-state"></span>' +
          '<p class="fb-privacy">' + t('fb.privacy') + '</p>' +
        '</div>' +
      '</div>';
    uiRoot().appendChild(backdrop);
    backdrop.addEventListener('click', function (e) { if (e.target === backdrop) hideFb(); });
    document.getElementById('fb-back').addEventListener('click', hideFb);
    var cidLine = document.getElementById('fb-cid-line');
    var myCid = deviceCid();
    if (myCid) {
      cidLine.querySelector('span').textContent = myCid;
      cidLine.hidden = false;
    }

    var fbMsg = document.getElementById('fb-msg');
    var fbContact = document.getElementById('fb-contact');
    var fbSend = document.getElementById('fb-send');
    var fbState = document.getElementById('fb-state');
    function setFbState(text, kind) {
      fbState.textContent = text;
      fbState.className = 'fb-state' + (kind ? ' ' + kind : '');
    }
    fbSend.addEventListener('click', function () {
      var msg = (fbMsg.value || '').trim();
      if (!msg) { setFbState(t('fb.errNoMsg'), 'err'); fbMsg.focus(); return; }
      var contact = (fbContact.value || '').trim();
      if (!contact) { setFbState(t('fb.errNoContact'), 'err'); fbContact.focus(); return; }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact)) {
        setFbState(t('fb.errEmail'), 'err'); fbContact.focus(); return;
      }
      fbSend.disabled = true;
      setFbState(t('fb.sending'), '');
      try {
        fetch(LB_API + '/api/feedback', {
          method: 'POST',
          body: JSON.stringify({ message: msg, contact: contact, src: 'balatro' })
        }).then(function (r) { return r.json(); }).then(function (j) {
          if (j && j.ok) {
            fbMsg.value = '';
            setFbState(t('fb.ok'), 'ok');
          } else {
            setFbState(t('fb.failPrefix') + ((j && j.error) || t('fb.failUnavailable')), 'err');
          }
        }).catch(function () {
          setFbState(t('fb.failNetwork'), 'err');
        }).then(function () { fbSend.disabled = false; });
      } catch (_) {
        fbSend.disabled = false;
        setFbState(t('fb.failUnsupported'), 'err');
      }
    });
  }

  // ---------- 隐私说明弹窗（文案结构复刻 3D-Breakout 隐私条款；云 ID 样式对齐） ----------
  function ensurePrivacyUI() {
    if (document.getElementById('privacy-backdrop')) return;
    var backdrop = document.createElement('div');
    backdrop.id = 'privacy-backdrop';
    var myCid = deviceCid();
    var cidLine = myCid
      ? '<div class="lb-cid">' + t('common.cloudId') + ' <span>' + myCid + '</span></div>'
      : '';
    backdrop.innerHTML =
      '<div class="lb-frame">' +
        '<div class="lb-panel">' +
          '<div class="lb-ptitle">' + t('privacy.title') + '</div>' +
          cidLine +
          '<div class="lb-privacy-text">' +
            t('privacy.l1') + '<br>' +
            t('privacy.l2') + '<br>' +
            t('privacy.l3') + '<br>' +
            t('privacy.l4') + '<br>' +
            t('privacy.l5') + '<br>' +
            t('privacy.l6') + '<br>' +
            t('privacy.l7') + '<br>' +
            t('privacy.l8') + '<br>' +
            t('privacy.l9') + '<br>' +
            t('privacy.l10') +
          '</div>' +
          '<button id="privacy-back">' + t('common.back') + '</button>' +
        '</div>' +
      '</div>';
    uiRoot().appendChild(backdrop);
    backdrop.addEventListener('click', function (e) { if (e.target === backdrop) hidePrivacy(); });
    document.getElementById('privacy-back').addEventListener('click', hidePrivacy);
  }

  function showPrivacy() {
    ensurePrivacyUI();
    document.getElementById('privacy-backdrop').classList.add('show');
  }

  function hidePrivacy() {
    var bd = document.getElementById('privacy-backdrop');
    if (bd) bd.classList.remove('show');
  }

  // ---------- 存档管理：导出 / 导入备份 ----------
  // 游戏存档在 Emscripten 内存 FS 的 /home/web_user/love/game 下，由 save_sync.js 写回
  // 浏览器 IndexedDB。无论应用内打开还是直接访问网址，存档都在浏览器里而不是服务器磁盘上，
  // 换浏览器 / 清数据即丢失——提供文件级导出与导入，供玩家自行备份和迁移。
  var SAVE_DIR = '/home/web_user/love/game';
  var SAVE_MAGIC = 'balatro-web-save';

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
      // 有本地服务器时把导入结果记为待上传，刷新后传给服务器而不是被旧档覆盖
      if (window.BalatroServerSync) window.BalatroServerSync.markLocalReplacement();
      // 交给 save_sync.js 的防抖流程落盘，避免与页面重载时的 pagehide 写回并发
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
        '<div id="save-btns">' +
          '<button id="save-export">' + t('save.export') + '</button>' +
          '<button id="save-import">' + t('save.import') + '</button>' +
        '</div>' +
        '<input type="file" id="save-file" accept=".json,.balatrosave,application/json" hidden>' +
        '<button id="save-back">' + t('common.back') + '</button>' +
      '</div></div>';
    uiRoot().appendChild(backdrop);
    backdrop.addEventListener('click', function (e) { if (e.target === backdrop) hideSave(); });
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
  function openSave() { ensureSaveUI(); document.getElementById('save-backdrop').classList.add('show'); }
  function hideSave() { var bd = document.getElementById('save-backdrop'); if (bd) bd.classList.remove('show'); }
  window.__balSaveBackup = buildSaveBackup; // 验收钩子
  window.__balSaveImport = applySaveBackup; // 验收钩子

  // ---------- 临时：导入 ATB 网页版导出的存档（仅控制台调用，前端不显示任何入口） ----------
  // ATB 导出格式：{ game_id:"atb_balatro", version:"1.0.0", timestamp, data:{ "1/meta.jkr":"return {...}", ... } }
  // 用法（DevTools 控制台）：__atbImportSave() 弹出文件选择框选 atb_balatro_save_*.json；
  // 或直接传对象/文本：__atbImportSave(jsonTextOrObj)。导入后自动刷新页面。
  var atbLock = false; // 写完到重载之间，禁止旧页面的游戏把内存里的旧档覆盖回 FS
  function atbFail(msg) {
    console.error('[atb-import] ' + msg);
    setSaveState(t('save.importFail') + msg, 'err');
    return false;
  }
  function atbWriteFiles(data) {
    var FS = window.Module && Module.FS;
    if (!FS) return atbFail('FS 尚未就绪');
    var enc = new TextEncoder();
    var keys = Object.keys(data).filter(function (k) { return /\.jkr$/i.test(k); });
    if (!keys.length) return atbFail('data 里没有 .jkr 文件');
    // 先整体校验，任一项不合法就放弃，避免留下半套存档
    var checked = {};
    keys.forEach(function (k) {
      if (k.indexOf('..') !== -1 || k.charAt(0) === '/' || /[\\:*?"<>|]/.test(k)) throw new Error('非法路径: ' + k);
      var v = data[k];
      if (typeof v !== 'string') throw new Error('文件内容不是字符串: ' + k);
      v = v.replace(/^\uFEFF/, '').replace(/^\s+/, '');
      // 游戏 get_compressed 只对 'return' 开头的文件跳过解压，明文必须是未压缩 Lua 表
      if (v.slice(0, 6) !== 'return') throw new Error('不是明文字符串表: ' + k);
      checked[k] = v;
    });

    var origWrite = FS.writeFile, origUnlink = FS.unlink;
    // 先停掉旧页面的游戏主循环：Lua 的 save_manager 走 FS.open/FS.write/FS.close 写文件，
    // 拦 FS.writeFile 拦不住它；循环停了它就不会再把内存里的旧档写回（图：高分表全 0）。
    var paused = false;
    try {
      if (window.Module && typeof Module.pauseMainLoop === 'function') { Module.pauseMainLoop(); paused = true; }
    } catch (e) { console.warn('[atb-import] pauseMainLoop 失败: ' + e.message); }
    atbLock = true;
    try {
      // 清空当前存档目录（与前端导入备份一致：整目录替换，不带入旧的 unlock_notify 等残留）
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
        FS.writeFile(dest, enc.encode(checked[k]));
        console.log('[atb-import] wrote ' + dest + ' (' + checked[k].length + ' chars)');
      });
    } catch (e) {
      atbLock = false;
      if (paused) { try { Module.resumeMainLoop && Module.resumeMainLoop(); } catch (e2) {} }
      return atbFail('导入失败: ' + e.message);
    }

    // 旧页面仍活着：Lua 的 save_manager 可能把导入前那份内存里的空 profile.jkr 写回，
    // 造成「收藏/进度在、高分表全 0」。锁住存档目录的写/删并立刻同步、立刻重载，不留竞态窗口。
    FS.writeFile = function (path) {
      if (String(path).indexOf(SAVE_DIR + '/') === 0) { console.warn('[atb-import] blocked write ' + path); return; }
      return origWrite.apply(this, arguments);
    };
    FS.unlink = function (path) {
      if (String(path).indexOf(SAVE_DIR + '/') === 0) { console.warn('[atb-import] blocked unlink ' + path); return; }
      return origUnlink.apply(this, arguments);
    };
    if (window.BalatroServerSync) window.BalatroServerSync.markLocalReplacement();
    setSaveState(t('save.importOk', { n: keys.length }), 'ok');
    var done = false;
    var finish = function () { if (!done) { done = true; location.reload(); } };
    try { FS.syncfs(false, finish); } catch (e) { console.error('[atb-import] syncfs 失败: ' + e.message); finish(); }
    setTimeout(finish, 2500); // syncfs 回调丢失时的兜底
    return true;
  }
  function importAtbSave(input) {
    if (!input) {
      var el = document.getElementById('atb-import-file');
      if (!el) {
        el = document.createElement('input');
        el.type = 'file'; el.accept = '.json,application/json'; el.id = 'atb-import-file';
        el.style.display = 'none';
        document.body.appendChild(el);
        el.addEventListener('change', function () {
          var f = el.files && el.files[0];
          if (!f) return;
          var reader = new FileReader();
          reader.onload = function () { importAtbSave(String(reader.result)); };
          reader.readAsText(f);
        });
      }
      el.value = '';
      el.click();
      return;
    }
    var obj = input;
    if (typeof input === 'string') {
      try { obj = JSON.parse(input); } catch (e) { return atbFail('JSON 解析失败: ' + e.message); }
    }
    if (!obj || !obj.data || typeof obj.data !== 'object') return atbFail('不是 ATB 导出存档（缺少 data）');
    if (obj.game_id && obj.game_id !== 'atb_balatro') return atbFail('game_id 不是 atb_balatro');
    try { return atbWriteFiles(obj.data); } catch (e) { return atbFail('导入失败: ' + e.message); }
  }
  window.__atbImportSave = importAtbSave; // 临时：ATB 存档导入（控制台可见）

  function showFb() {
    ensureFbUI();
    document.getElementById('fb-backdrop').classList.add('show');
  }

  function hideFb() {
    var bd = document.getElementById('fb-backdrop');
    if (bd) bd.classList.remove('show');
  }

  function hideAbout() {
    var bd = document.getElementById('about-backdrop');
    if (bd) bd.classList.remove('show');
  }

  function openAbout() {
    ensureAboutUI();
    document.getElementById('about-backdrop').classList.add('show');
  }

  // 分数格式化：<1e7 用千分位，更大走科学计数（对齐游戏内大数字显示习惯）
  function fmtScore(n) {
    n = Number(n) || 0;
    if (!isFinite(n)) return '—';
    if (n < 1e7) return String(Math.floor(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    var e = Math.floor(Math.log10(n));
    return (n / Math.pow(10, e)).toFixed(2) + 'e' + e;
  }

  /* 底部个人最佳栏：我｜昵称｜最佳成绩｜当前排名（huarong renderMe 同构） */
  function lbSetMe(scoreTxt, rankTxt, meName) {
    var meEl = document.getElementById('lb-me');
    if (!meEl) return;
    if (!meName || !rankTxt) { meEl.hidden = true; return; }
    meEl.innerHTML = '<span class="lb-rank">' + t('common.me') + '</span>' +
      '<span class="lb-name"></span>' +
      (scoreTxt != null ? '<span class="lb-s1">' + scoreTxt + '</span>' : '') +
      '<span class="lb-s2">' + rankTxt + '</span>';
    var span = meEl.querySelector('.lb-name');
    if (span) span.textContent = meName;
    meEl.hidden = false;
  }

  function renderRuns(rows, meName, extra) {
    var list = document.getElementById('lb-list');
    if (!rows.length) {
      list.innerHTML = '<div class="lb-empty">' + t('runs.empty') + '</div>';
      lbSetMe('', '', meName);
      return;
    }
    var html = '<table class="lb-table"><thead><tr>' +
      '<th>#</th><th>' + t('runs.thPlayer') + '</th><th>' + t('runs.thScore') + '</th><th>' + t('runs.thAnte') + '</th><th>' + t('runs.thMoney') + '</th><th>' + t('runs.thDeck') + '</th><th>' + t('runs.thResult') + '</th><th>' + t('runs.thDate') + '</th>' +
      '</tr></thead><tbody>';
    // 十条展示（复刻华容道 hr-lb.js render：只展示 10 行，不足补占位行）
    var shown = Math.min(rows.length, 10);
    for (var i = 0; i < shown; i++) {
      var r = rows[i];
      var d = r.ts ? new Date(Number(r.ts)) : (r.date ? new Date(r.date) : null);
      var dateStr = d && !isNaN(d.getTime()) ? d.toISOString().slice(0, 10) : '';
      html += '<tr' + (r.win ? ' class="lb-win"' : '') + '>' +
        '<td class="lb-rank-' + Math.min(i + 1, 3) + '">' + (i + 1) + '</td>' +
        '<td>' + esc(r.name || t('common.unknownJoker')) + '</td>' +
        '<td class="lb-score">' + fmtScore(r.score) + '</td>' +
        '<td class="lb-ante">' + esc(r.ante) + '</td>' +
        '<td class="lb-money">$' + esc(r.dollars) + '</td>' +
        '<td>' + esc(r.deck || '-') + '</td>' +
        '<td>' + (r.win ? t('runs.win') : t('runs.lose')) + '</td>' +
        '<td>' + dateStr + '</td>' +
      '</tr>';
    }
    for (var g = shown; g < 10; g++) {
      html += '<tr class="lb-ghost">' +
        '<td class="lb-rank-1">' + (g + 1) + '</td>' +
        '<td></td><td></td><td></td><td></td><td></td><td></td><td></td>' +
      '</tr>';
    }
    html += '</tbody></table>';
    list.innerHTML = html;
    // 底部个人最佳：榜内名次直接取；榜外用服务端 meRank（附前 X%）
    if (!meName) { lbSetMe('', '', meName); return; }
    var meIdx = -1;
    for (var j = 0; j < rows.length; j++) {
      if (rows[j].name === meName) { meIdx = j; break; }
    }
    var best = meIdx >= 0 ? rows[meIdx].score
      : (extra && extra.me && extra.me.score != null ? extra.me.score : null);
    var rankTxt;
    if (meIdx >= 0) {
      rankTxt = '#' + (meIdx + 1);
    } else if (extra && extra.meRank) {
      var total = extra.total || extra.meRank;
      rankTxt = t('runs.rankExpr', { rank: extra.meRank, pct: Math.max(1, Math.ceil(extra.meRank / total * 100)) });
    } else {
      rankTxt = t('runs.noRankYet');
    }
    lbSetMe(best != null ? fmtScore(best) : '—', rankTxt, meName);
  }

  // 本地榜-底注征程（检测到本地服务时常驻）：读 /api/local/leaderboard
  function loadLocalBoard() {
    var list = document.getElementById('lb-list');
    if (!list) return;
    list.innerHTML = '<div class="lb-loading">' + t('common.loading') + '</div>';
    var meName = getLbName().trim();
    var seq = ++lbSeq;
    fetch(LB_LOCAL_BASE + '/api/local/leaderboard', { cache: 'no-cache' })
      .then(function (r) { return r.json(); })
      .then(function (res) {
        if (seq !== lbSeq) return;
        var rows = Array.isArray(res) ? res : (res && Array.isArray(res.top) ? res.top : []);
        renderRuns(rows, meName, null);
      })
      .catch(function (err) {
        if (seq !== lbSeq) return;
        list.innerHTML = '<div class="lb-empty">' + t('local.fail') + esc(err && err.message ? err.message : err) + '</div>';
        lbSetMe('', '', meName);
      });
  }

  // 在线榜-底注征程（自愿加入）：未加入时只显示引导，加入后才读在线榜服务器
  function loadOnlineBoard() {
    var list = document.getElementById('lb-list');
    if (!list) return;
    var meName = getLbName().trim();
    if (!isOnlineJoined()) {
      showOnlineGate('runs');
      return;
    }
    list.innerHTML = '<div class="lb-loading">' + t('common.loading') + '</div>';
    var seq = ++lbSeq;
    fetch(LB_API + '/api/leaderboard?n=20' + (meName ? '&me=' + encodeURIComponent(meName) : ''),
      { cache: 'no-cache' })
      .then(function (r) { return r.json(); })
      .then(function (res) {
        if (seq !== lbSeq) return;
        var rows = (res && res.ok && Array.isArray(res.top)) ? res.top : [];
        renderRuns(rows, meName, {
          me: res && res.me ? res.me : null,
          meRank: res && res.meRank ? res.meRank : null,
          total: res && res.total ? res.total : 0,
        });
      })
      .catch(function () {
        if (seq !== lbSeq) return;
        list.innerHTML = '<div class="lb-empty">' + t('online.unavailable') + '</div>';
        lbSetMe('', '', meName);
      });
  }

  function openLeaderboard() {
    ensureLeaderboardUI();
    var bd = document.getElementById('lb-backdrop');
    var nameInput = document.getElementById('lb-name');
    nameInput.value = getLbName();
    bd.classList.add('show');
    updateCheatNote();
    getLocalBoardReady().then(function (ok) {
      syncLocalTab(ok);
      loadLbTab();
    });
  }

  function showLbToast(text) {
    var t = document.createElement('div');
    t.className = 'lb-toast';
    t.textContent = text;
    uiRoot().appendChild(t);
    setTimeout(function () { t.classList.add('show'); }, 20);
    setTimeout(function () {
      t.classList.remove('show');
      setTimeout(function () { t.remove(); }, 300);
    }, 2600);
  }

  function submitScore(jsonText) {
    var data;
    try { data = JSON.parse(jsonText); } catch (e) { record('error', ['score-submit bad json', jsonText]); return; }
    data.name = getLbName() || t('common.unknownJoker');
    data.cid = deviceCid();
    // 「解锁全部」是原版自带的作弊标记（会禁用该档成就）：本地/在线 × 底注/进度四榜全部排除
    cheatProfile = (data.all_unlocked === true) || (data.all_unlocked === undefined && cheatProfile);
    if (cheatProfile) {
      updateCheatNote();
      showLbToast(t('lb.cheatNote'));
      record('log', ['unlock-all profile, score submission skipped']);
      return Promise.resolve();
    }
    return getLocalBoardReady().then(function (hasLocal) {
      var tasks = [];
      var localWritten = false, onlineRank = 0, onlineErr = '';

      // 本地 PK 榜：探测到共享本地榜服务（自建 / 自部署服务器）时始终写它
      if (hasLocal) {
        tasks.push(fetch(LB_LOCAL_BASE + '/api/local/leaderboard', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(data)
        }).then(function (r) {
          if (!r.ok) throw new Error('HTTP ' + r.status);
          localWritten = true;
        }).catch(function (e) {
          record('error', ['local score submit failed', e && e.message ? e.message : String(e)]);
        }));
      }

      // 在线榜：仅玩家自愿加入后才写在线榜服务器（不带 Content-Type 的简单请求，免 CORS 预检）
      if (isOnlineJoined()) {
        tasks.push(fetch(LB_API + '/api/leaderboard', {
          method: 'POST',
          body: JSON.stringify(data)
        }).then(function (r) { return r.json(); }).then(function (res) {
          if (res && res.ok) {
            // 记录最近一次上传用的昵称：改名时据此让服务端迁移旧成绩
            try { localStorage.setItem('balatro_lb_lastsub', data.name); } catch (_) { }
            onlineRank = res.rank || 0;
          } else {
            onlineErr = (res && res.error) || t('common.unknownError');
          }
        }).catch(function (err) {
          onlineErr = err && err.message ? err.message : String(err);
        }));
      }

      return Promise.all(tasks).then(function () {
        if (isOnlineJoined()) {
          if (onlineErr) showLbToast(t('score.onlineFail') + onlineErr);
          else showLbToast((localWritten ? t('score.localPlusOnline') : t('score.onlineOnly')) +
            t('score.uploaded', { ante: data.ante,
              rank: onlineRank ? t('score.rankSuffix', { n: onlineRank }) : '',
              win: data.win ? ' 🏆' : '' }));
        } else if (hasLocal) {
          showLbToast(localWritten ? t('score.localUploaded', { ante: data.ante, win: data.win ? ' 🏆' : '' }) : t('score.localUnavailable'));
        } else {
          showLbToast(t('score.localOnly'));
        }
      });
    });
  }

  // 生涯&小丑：游戏端每次打开弹窗都会推一份档案快照
  function syncStats(jsonText) {
    var data;
    try { data = JSON.parse(jsonText); } catch (e) { record('error', ['lb-sync bad json', jsonText]); return; }
    data.name = getLbName() || t('common.unknownJoker');
    data.cid = deviceCid(); // 档案按云 ID 归属：改名不分裂档案
    data.synced_at = new Date().toISOString().slice(0, 19) + 'Z';
    // 打开排行榜时游戏端会先推一份档案快照：据此刷新作弊档标记并阻止上传进度
    cheatProfile = (data.all_unlocked === true) || (data.all_unlocked === undefined && cheatProfile);
    updateCheatNote();
    if (cheatProfile) {
      record('log', ['unlock-all profile, progress sync skipped']);
      return Promise.resolve();
    }
    return getLocalBoardReady().then(function (hasLocal) {
      var tasks = [];
      // 探测到共享本地榜服务：始终写本地 /api/local/progress
      if (hasLocal) {
        tasks.push(fetch(LB_LOCAL_BASE + '/api/local/progress', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(data)
        }).catch(function (e) {
          record('error', ['local stats sync failed', e && e.message ? e.message : String(e)]);
        }));
      }
      // 在线榜：仅玩家自愿加入后才写在线榜服务器
      if (isOnlineJoined()) {
        tasks.push(fetch(LB_API + '/api/progress', {
          method: 'POST',
          body: JSON.stringify(data)
        }).then(function (r) { return r.json(); }).then(function (res) {
          if (res && res.ok) record('log', ['stats synced for', data.name]);
          else record('error', ['stats sync failed', 'worker returned ok=false']);
        }).catch(function (err) {
          record('error', ['stats sync failed', err && err.message ? err.message : String(err)]);
        }));
      }
      return Promise.all(tasks);
    });
  }

  // 进度榜：与配置页进度面板同源的 4 项分进度，按总进度排名
  var PROGRESS_KEYS = [
    ['discovered'], ['challenges'], ['joker_stickers'], ['deck_stakes']
  ];

  // 进度榜按来源分两份：online = 在线榜服务器 /api/progress，local = 本地服务器 /api/local/progress
  function loadCareerBoard(source) {
    var list = document.getElementById('lb-list');
    if (!list) return;
    var isLocal = source === 'local';
    var label = isLocal ? t('career.labelLocal') : t('career.labelOnline');
    list.innerHTML = '<div class="lb-loading">' + t('common.loading') + '</div>';
    var meName = getLbName().trim();
    var seq = ++lbSeq;
    fetch((isLocal ? LB_LOCAL_BASE + '/api/local/progress' : LB_API + '/api/progress'),
      { cache: 'no-cache' })
      .then(function (r) { return r.json(); })
      .then(function (res) {
        if (Array.isArray(res)) return res;
        return (res && Array.isArray(res.players)) ? res.players : [];
      })
      .then(function (players) {
        if (seq !== lbSeq) return; // 切榜竞态守卫
        if (!Array.isArray(players) || players.length === 0) {
          list.innerHTML = '<div class="lb-empty">' + t('career.empty', { label: label }) + '</div>';
          lbSetMe('', '', meName);
          return;
        }
        // 总收集百分比 = 4 项进度 (Σ已解锁 / Σ总数)，按它排名；四项具体进度同排展示
        var rows = [];
        for (var i = 0; i < players.length; i++) {
          var p = players[i];
          var hSum = 0, oSum = 0, parts = [];
          for (var k = 0; k < PROGRESS_KEYS.length; k++) {
            var pg = (p.progress && p.progress[PROGRESS_KEYS[k][0]]) || {};
            hSum += pg.h || 0;
            oSum += pg.o || 0;
            parts.push(pg.o > 0 ? Math.round(100 * (pg.h || 0) / pg.o) : 0);
          }
          rows.push({
            name: p.name || t('common.unknownJoker'),
            pct: oSum > 0 ? (100 * hSum / oSum) : 0,
            parts: parts,
          });
        }
        rows.sort(function (a, b) { return b.pct - a.pct; });

        // 紧凑表格行（与底注征程同款）：十条展示 + 占位行
        var html = '<table class="lb-table lb-career"><thead><tr>' +
          '<th>#</th><th>' + t('runs.thPlayer') + '</th><th>' + t('career.thTotal') + '</th><th>' + t('career.thCollection') + '</th><th>' + t('career.thChallenges') + '</th><th>' + t('career.thStickers') + '</th><th>' + t('career.thStakes') + '</th>' +
          '</tr></thead><tbody>';
        var shown = Math.min(rows.length, 10);
        for (var ii = 0; ii < shown; ii++) {
          var r = rows[ii];
          html += '<tr' + (meName && r.name === meName ? ' class="lb-win"' : '') + '>' +
            '<td class="lb-rank-' + Math.min(ii + 1, 3) + '">' + (ii + 1) + '</td>' +
            '<td class="lb-nametd">' + esc(r.name) + '</td>' +
            '<td class="lb-score">' + r.pct.toFixed(1) + '%</td>' +
            '<td class="lb-sub">' + r.parts[0] + '%</td>' +
            '<td class="lb-sub">' + r.parts[1] + '%</td>' +
            '<td class="lb-sub">' + r.parts[2] + '%</td>' +
            '<td class="lb-sub">' + r.parts[3] + '%</td>' +
          '</tr>';
        }
        for (var g = shown; g < 10; g++) {
          html += '<tr class="lb-ghost">' +
            '<td class="lb-rank-1">' + (g + 1) + '</td>' +
            '<td></td><td></td><td></td><td></td><td></td><td></td>' +
          '</tr>';
        }
        html += '</tbody></table>';
        list.innerHTML = html;
        // 底部「我」栏：进度榜回全部玩家，名次是精确值
        if (!meName) { lbSetMe('', '', meName); return; }
        var meIdx = -1;
        for (var j = 0; j < rows.length; j++) {
          if (rows[j].name === meName) { meIdx = j; break; }
        }
        if (meIdx >= 0) {
          lbSetMe(rows[meIdx].pct.toFixed(1) + '%', '#' + (meIdx + 1), meName);
        } else {
          lbSetMe('', '', meName);
        }
      }).catch(function (err) {
        if (seq !== lbSeq) return;
        list.innerHTML = '<div class="lb-empty">' + t('career.fail', { label: label }) + esc(err && err.message ? err.message : err) + '</div>';
        lbSetMe('', '', meName);
      });
  }

  // 存档落盘（内存文件系统 → IndexedDB）见 save_sync.js：love.js 只在 beforeunload 时写回，
  // 而飞牛应用窗口是 iframe，关窗时不触发 beforeunload。原先这里调用的 Module.exit(0) 是
  // 空操作（love.js 未导出 Module.exit），已移除。

  // WebGL 上下文丢失监听：preventDefault 才允许浏览器之后自动恢复
  canvas.addEventListener('webglcontextlost', function (e) {
    record('gl', ['CONTEXT LOST']);
    e.preventDefault();
  }, false);
  canvas.addEventListener('webglcontextrestored', function () {
    record('gl', ['CONTEXT RESTORED']);
  }, false);

  // 页面获得焦点时回聚焦 canvas（iframe 内嵌也需要）
  window.onclick = function () { window.focus(); if (canvas) canvas.focus(); };

  // DOM 输入框按键保护：游戏 SDL 的 keydown 会对 Backspace 等 preventDefault，
  // 输入框内打字/删字被吃。捕获阶段解除拦截（同 paste 桥手法，游戏仍收到按键）。
  window.addEventListener('keydown', function (event) {
    var t = event.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) {
      event.preventDefault = function () { };
    }
  }, true);

  // 手机竖屏旋转 —— 做法对齐黄金矿工 app/index.html：
  // ① 触屏判定用 ontouchstart/maxTouchPoints（黄金矿工同款；matchMedia
  //    pointer:coarse 在用户手机 webview 上不触发）
  // ② 旋转与居中同一套 CSS：left/top 50% + translate(-50%,-50%) rotate(90deg)
  // ③ 坐标：Ruffle 读 offsetX（浏览器对 CSS transform 的原生逆映射，黄金矿工
  //    因此零代码就命中正确）；love.js 的 SDL 读 clientX − getBoundingClientRect()
  //    自行换算（love.min.js 实测：SDL1 Browser 胶水、__fillMouseEventData、
  //    touch 处理三处全是 clientX−rect.left，且完全不含 pointer 事件），旋转后
  //    必须逆映射。在 Touch / MouseEvent 的【原型】上重定义 clientX/clientY
  //    （Touch 另有 pageX/pageY）：rot90 时把屏幕坐标经 rotate(90deg) 的精确
  //    几何逆映射换回画布 client 系。SDL（touch + mouse）、浏览器合成鼠标事件、
  //    pointer 事件全部经同一出口，不再逐事件改写实例属性——部分手机引擎对
  //    Touch 实例 defineProperty 会失败或对象被冻结，改写落空即真机点击错位。
  var IS_TOUCH = 'ontouchstart' in window || (navigator.maxTouchPoints || 0) > 0;

  function rotPairFromClient(ox, oy) {
    if (!canvas.classList.contains('rot90')) return null;
    var r = canvas.getBoundingClientRect();
    if (!r.width || !r.height) return null;
    var W = parseFloat(canvas.style.width), H = parseFloat(canvas.style.height);
    if (!W || !H) return null;
    // rotate(90deg)（绕盒中心，黄金矿工同款居中）的精确几何逆映射：
    // 局部 x = clientY − AABB.top；局部 y = AABB.right − clientX。
    // 再按 SDL 换算式（gameX=(clientX−left)×(canvas.width/rect.width)）反推 client'，
    // 使 gameX = 局部坐标 × (canvas.width / 盒宽)，与未旋转时同一换算。
    var lx = oy - r.top, ly = r.left + r.width - ox;
    return [r.left + lx * (r.width / W), r.top + ly * (r.height / H)];
  }
  function rotPairFromPage(ox, oy) {
    var sx = window.scrollX || 0, sy = window.scrollY || 0;
    var t = rotPairFromClient(ox - sx, oy - sy);
    return t ? [t[0] + sx, t[1] + sy] : null;
  }
  var rotRemapProto = (function () {
    var T = window.Touch, M = window.MouseEvent;
    if (!T || !M) return false;
    var origT = {}, origM = {}, ok = true;
    ['clientX', 'clientY', 'pageX', 'pageY'].forEach(function (p) {
      var d = Object.getOwnPropertyDescriptor(T.prototype, p);
      if (d && d.get && d.configurable) origT[p] = d; else ok = false;
    });
    ['clientX', 'clientY'].forEach(function (p) {
      var d = Object.getOwnPropertyDescriptor(M.prototype, p);
      if (d && d.get && d.configurable) origM[p] = d; else ok = false;
    });
    if (!ok) return false;
    function patch(proto, prop, orig, make) {
      // make 返回 null/undefined 表示不变换（未旋转或几何暂不可用）。
      // 只有「有限数值」才替换，其余一律回退原值——此前把 make 的 null
      // 当成变换结果直接返回，桌面（永不 rot90）clientX 全被读成 null，点击失效。
      Object.defineProperty(proto, prop, {
        get: function () {
          var v = make.call(this);
          return (typeof v === 'number' && isFinite(v)) ? v : orig.get.call(this);
        },
        set: undefined, configurable: true, enumerable: orig.enumerable,
      });
    }
    try {
      patch(T.prototype, 'clientX', origT.clientX, function () {
        var t = rotPairFromClient(origT.clientX.get.call(this), origT.clientY.get.call(this));
        return t && t[0];
      });
      patch(T.prototype, 'clientY', origT.clientY, function () {
        var t = rotPairFromClient(origT.clientX.get.call(this), origT.clientY.get.call(this));
        return t && t[1];
      });
      patch(T.prototype, 'pageX', origT.pageX, function () {
        var t = rotPairFromPage(origT.pageX.get.call(this), origT.pageY.get.call(this));
        return t && t[0];
      });
      patch(T.prototype, 'pageY', origT.pageY, function () {
        var t = rotPairFromPage(origT.pageX.get.call(this), origT.pageY.get.call(this));
        return t && t[1];
      });
      patch(M.prototype, 'clientX', origM.clientX, function () {
        var t = rotPairFromClient(origM.clientX.get.call(this), origM.clientY.get.call(this));
        return t && t[0];
      });
      patch(M.prototype, 'clientY', origM.clientY, function () {
        var t = rotPairFromClient(origM.clientX.get.call(this), origM.clientY.get.call(this));
        return t && t[1];
      });
      return true;
    } catch (e) {
      // 任一失败：整体还原原始描述符，走逐事件兜底
      try {
        Object.defineProperties(T.prototype, origT);
        Object.defineProperties(M.prototype, origM);
      } catch (e2) { }
      return false;
    }
  })();

  if (!rotRemapProto) {
    // 兜底：捕获阶段逐事件改写实例属性（鼠标事件优先 offsetX——浏览器原生逆映射）
    function remapRotatedEvent(e) {
      if (!canvas.classList.contains('rot90')) return;
      var r = canvas.getBoundingClientRect();
      if (!r.width || !r.height) return;
      var W = parseFloat(canvas.style.width), H = parseFloat(canvas.style.height);
      if (!W || !H) return;
      var fix = function (obj, lx, ly) {
        if (!obj || obj.__rot) return;
        var nx = r.left + lx * (r.width / W);
        var ny = r.top + ly * (r.height / H);
        Object.defineProperty(obj, 'clientX', { value: nx });
        Object.defineProperty(obj, 'clientY', { value: ny });
        Object.defineProperty(obj, 'pageX', { value: nx });
        Object.defineProperty(obj, 'pageY', { value: ny });
        obj.__rot = true;
      };
      if (e.changedTouches) {
        for (var i = 0; i < e.changedTouches.length; i++) {
          var a = e.changedTouches[i];
          fix(a, a.clientY - r.top, r.left + r.width - a.clientX);
        }
        for (var j = 0; j < e.touches.length; j++) {
          var b = e.touches[j];
          fix(b, b.clientY - r.top, r.left + r.width - b.clientX);
        }
        for (var k = 0; k < (e.targetTouches || []).length; k++) {
          var c = e.targetTouches[k];
          fix(c, c.clientY - r.top, r.left + r.width - c.clientX);
        }
      } else {
        var lx = (typeof e.offsetX === 'number') ? e.offsetX : e.clientY - r.top;
        var ly = (typeof e.offsetY === 'number') ? e.offsetY : r.left + r.width - e.clientX;
        fix(e, lx, ly);
      }
    }
    ['touchstart', 'touchmove', 'touchend', 'touchcancel', 'mousedown', 'mousemove', 'mouseup', 'click']
      .forEach(function (t) {
        window.addEventListener(t, function (e) {
          if (e.target === canvas) remapRotatedEvent(e);
        }, true);
      });
  }

  // 全屏（黄金矿工机制）：进入成功后锁横屏——锁成功 = 系统横屏原生显示，
  // 旋转兜底自动退出；锁失败静默，由 CSS 旋转兜底。自动尝试放在【touchend】
  // 且失败不封旗、每次抬手重试：requestFullscreen 在 fnOS webview 等内嵌环境
  // 常被拒绝，此前 touchstart 触发 + 一次封旗 = 永远不会再全屏（用户反馈
  // 「手机分辨率下点击没有自动全屏」）；放抬手后触发也避免点击中途改视口。
  var fsAutoDone = false;
  canvas.addEventListener('touchend', function () {
    if (fsAutoDone || document.fullscreenElement || document.webkitFullscreenElement) {
      fsAutoDone = true;
      return;
    }
    var el = document.documentElement;
    var fn = el.requestFullscreen || el.webkitRequestFullscreen;
    if (!fn) return; // 引擎不支持：留按钮给用户显式重试
    var p;
    try { p = fn.call(el); } catch (e) { return; }
    if (p && p.then) {
      p.then(function () {
        fsAutoDone = true;
        try {
          if (screen.orientation && screen.orientation.lock) {
            screen.orientation.lock('landscape').catch(function () { });
          }
        } catch (e2) { }
      }).catch(function () { });
    } else {
      fsAutoDone = true; // webkit 老接口无 Promise，调用即视为已提交
    }
  }, { passive: true });

  // 竖屏点击诊断浮层（?debug=1 才显示）：只读不改，真机排查点击错位时截图用。
  // 显示：视口/几何状态 + 最近一次指针事件的原始 client/offset + 游戏实际收到的
  // 坐标（debug-mouse 桥）。若「游戏收到」与点击的视觉位置不符，对照浮层数据定位。
  if (location.search.indexOf('debug=1') !== -1) {
    var dbg = document.createElement('div');
    dbg.id = 'dbg';
    dbg.classList.add('show');
    document.body.appendChild(dbg);
    var dbgState = { ev: '（无）', lastTouch: '（无）' };
    function dbgRender() {
      var r = canvas.getBoundingClientRect();
      var lines = [
        'BUILD 20261122c proto=' + (rotRemapProto ? 'Y' : 'N') + ' touch=' + (IS_TOUCH ? 'Y' : 'N'),
        'viewport ' + window.innerWidth + 'x' + window.innerHeight + ' dpr=' + (window.devicePixelRatio || 1),
        'rot90=' + canvas.classList.contains('rot90') + ' rect ' +
          Math.round(r.left) + ',' + Math.round(r.top) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height),
        'style ' + canvas.style.width + ' x ' + canvas.style.height,
        'fs=' + (typeof (document.documentElement.requestFullscreen || document.documentElement.webkitRequestFullscreen)) +
          ' active=' + !!(document.fullscreenElement || document.webkitFullscreenElement),
        'ua=' + (navigator.userAgent || '').slice(0, 60),
        'ev ' + dbgState.ev,
        'touch ' + dbgState.lastTouch,
        'game ' + (window.__debugMouse || []).slice(-3).join(' | ') || '（无）',
      ];
      dbg.textContent = lines.join('\n');
    }
    ['pointerdown', 'mousedown', 'touchstart', 'touchend'].forEach(function (t) {
      window.addEventListener(t, function (e) {
        var parts = [t, 'tgt=' + (e.target && e.target.id || e.target && e.target.tagName)];
        if (typeof e.clientX === 'number') parts.push('c=' + Math.round(e.clientX) + ',' + Math.round(e.clientY));
        if (typeof e.offsetX === 'number') parts.push('o=' + Math.round(e.offsetX) + ',' + Math.round(e.offsetY));
        if (e.changedTouches && e.changedTouches[0]) {
          parts.push('t0=' + Math.round(e.changedTouches[0].clientX) + ',' + Math.round(e.changedTouches[0].clientY));
        }
        dbgState.ev = parts.join(' ');
        dbgRender();
      }, true);
    });
    setInterval(dbgRender, 600);
    dbgRender();
  }

  // 方向键/回车不滚动页面
  var codes = [37, 38, 39, 40, 13];
  window.addEventListener('keydown', function (e) {
    var t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
    if (codes.indexOf(e.keyCode || e.which || 0) > -1) e.preventDefault();
  });

  // 加载进度（红圈下方文本+细条，黄金矿工加载页同思路）：game.love 约 58MB，
  // 流式读取边下边显示「已加载 x / y MB（p%）· n s」；wasm 编译/启动阶段换文案。
  // 游戏窗口出现（onRuntimeInitialized）与出错（fail）时隐藏。
  var loadInfoEl = document.getElementById('load-info');
  function fmtMB(n) { return (n / 1048576).toFixed(1) + ' MB'; }
  function loadInfoShow(text, ratio) {
    if (!loadInfoEl) return;
    loadInfoEl.firstChild.textContent = text;
    var fill = loadInfoEl.querySelector('.fill');
    if (fill) fill.style.width = Math.round(Math.min(Math.max(ratio, 0), 1) * 100) + '%';
  }
  function loadInfoHide() { if (loadInfoEl) loadInfoEl.classList.add('hidden'); }

  function start() {
    spinner.className = 'loading';
    setupClipboardBridge();
    loadInfoShow(t('common.prepare'), 0);
    // 本地服务器（自建 / 自部署）存档同步：与游戏包下载并行探测并读取服务器存档，
    // 在 love.js 启动前就绪；随后由 installFSHook 在 IDBFS 读回本地存档之后覆盖写入
    var serverSyncReady = (window.BalatroServerSync && window.BalatroServerSync.prepare)
      ? window.BalatroServerSync.prepare() : Promise.resolve(false);

    // Workers 静态资源单文件上限 25MiB：官网把 game.love 拆成分片，
    // 本地/fpk 仍是单文件。优先单文件，404 时按分片顺序读取并拼接。
    var GAME_PARTS = ['game/game.love.part1', 'game/game.love.part2'];
    function readData(res) {
      // 流式读取：边下边显示进度（Content-Length 缺失或老引擎无流则退回整包）
      var total = parseInt(res.headers.get('Content-Length') || '0', 10) || 0;
      if (!res.body || !res.body.getReader) {
        return res.arrayBuffer().then(function (buf) {
          loadInfoShow(t('common.loaded') + ' ' + fmtMB(buf.byteLength), 1);
          return new Uint8Array(buf);
        });
      }
      var reader = res.body.getReader();
      var t0 = Date.now(), got = 0, chunks = [];
      function pump() {
        return reader.read().then(function (r) {
          if (r.done) return;
          chunks.push(r.value);
          got += r.value.length;
          var pct = total ? Math.round(got / total * 100) : 0;
          loadInfoShow(t('common.loaded') + ' ' + (total ? fmtMB(got) + ' / ' + fmtMB(total) + '（' + pct + '%）' : fmtMB(got)) +
            ' · ' + Math.round((Date.now() - t0) / 1000) + 's', total ? got / total : 0);
          return pump();
        });
      }
      return pump().then(function () {
        var data = new Uint8Array(got);
        for (var i = 0, o = 0; i < chunks.length; i++) { data.set(chunks[i], o); o += chunks[i].length; }
        return data;
      });
    }
    function loadParts(i, acc) {
      if (i >= GAME_PARTS.length) {
        loadInfoShow(t('common.startEngine'), 1);
        var data = new Uint8Array(acc.total);
        var o = 0;
        for (var k = 0; k < acc.chunks.length; k++) { data.set(acc.chunks[k], o); o += acc.chunks[k].length; }
        return data;
      }
      return fetch(GAME_PARTS[i] + '?v=' + GAME_VER, { cache: 'force-cache' }).then(function (res) {
        if (!res.ok) throw new Error(GAME_PARTS[i] + ' HTTP ' + res.status);
        return readData(res);
      }).then(function (part) {
        acc.chunks.push(part);
        acc.total += part.byteLength;
        loadInfoShow(t('common.loaded') + ' ' + fmtMB(acc.total) + '（' + t('common.partShard') + ' ' + (i + 1) + '/' + GAME_PARTS.length + '）', (i + 1) / GAME_PARTS.length);
        return loadParts(i + 1, acc);
      });
    }
    fetch('game/game.love?v=' + GAME_VER, { cache: 'force-cache' }).then(function (res) {
      if (res.ok) return readData(res).then(function (data) {
        loadInfoShow(t('common.startEngine'), 1);
        return data;
      });
      loadInfoShow(t('common.loadParts'), 0);
      return loadParts(0, { chunks: [], total: 0 });
    }).then(function (data) {

      var Module = window.Module || {};
      window.Module = Module;
      Module.INITIAL_MEMORY = 268435456;
      Module.canvas = canvas;
      Module.printErr = console.error;
      Module.arguments = ['game.love']; // 第一个参数是包路径
      Module.preRun = [
        function () {
          Module.addRunDependency('fp game.love');
          Module.FS_createDataFile('/', 'game.love', data, true, true, true);
          Module.removeRunDependency('fp game.love');
          // 本地服务器存档水合：此时 IDBFS 已读回本地存档、Lua 尚未启动，把服务器各槽位存档合并覆盖进内存 FS
          if (window.BalatroServerSync) window.BalatroServerSync.onPreRun(Module);
        }
      ];
      Module.onRuntimeInitialized = function () {
        spinner.className = 'hidden';
        loadInfoHide();
        canvas.style.display = 'block';
        canvas.focus();
        fitCanvas();
        if (window.BalatroServerSync) window.BalatroServerSync.onRuntimeReady();
      };

      // 画布等比缩放居中：backing 由 love.js 按游戏窗口(conf.lua 1280×720)设置，
      // 若 CSS 拉伸填满窗口（如 1280×800），两轴映射比例不一致，鼠标命中区会与
      // 画面错位约几十px——大按钮感知不到，主菜单 44px 小图标刚好错过。
      // 等比缩放后两轴比例一致，命中区=画面；全屏切换时 canvas 尺寸变化也会重算。
      // 手机竖屏（黄金矿工同款 IS_TOUCH + 竖持判定）：把 16:9 的游戏旋转 90°，
      // 居中用黄金矿工的 left/top 50% + translate(-50%,-50%) rotate(90deg)，
      // 旋转绕盒中心进行、AABB 恒为屏幕正中；回横屏时清掉内联样式还原
      // inset:0 + margin:auto 的原生居中，防止残留 left/top/margin 偏移。
      function isPortraitPhone() {
        return IS_TOUCH && window.innerHeight > window.innerWidth;
      }
      function fitCanvas() {
        var bw = canvas.width, bh = canvas.height;
        if (!bw || !bh) return;
        var portrait = isPortraitPhone();
        canvas.classList.toggle('rot90', portrait);
        var ui = document.getElementById('rot-root'); // 弹窗挂载层随画布同转
        if (ui) ui.classList.toggle('rot90', portrait);
        var vw = portrait ? window.innerHeight : window.innerWidth; // 旋转后游戏横向对应的可用长度
        var vh = portrait ? window.innerWidth : window.innerHeight; // 游戏纵向对应的可用长度
        var s = Math.min(vw / bw, vh / bh);
        canvas.style.width = Math.round(bw * s) + 'px';
        canvas.style.height = Math.round(bh * s) + 'px';
        if (portrait) {
          canvas.style.margin = '0';
          canvas.style.left = '50%';
          canvas.style.top = '50%';
          canvas.style.transform = 'translate(-50%, -50%) rotate(90deg)';
        } else {
          canvas.style.margin = '';
          canvas.style.left = '';
          canvas.style.top = '';
          canvas.style.transform = '';
        }
      }
      window.addEventListener('resize', fitCanvas);
      window.addEventListener('orientationchange', fitCanvas);
      new MutationObserver(fitCanvas).observe(canvas, { attributes: true, attributeFilter: ['width', 'height'] });

      // 运行时脚本导出 Love(Module)。先同源取 love.wasm 塞进 Module.wasmBinary：
      // love.min.js 是 SINGLE_FILE 构建（wasm 内嵌 data: URI），emscripten 启动时
      // 会 fetch 这个 data: URI——在 CSP 限 connect-src 的环境（官网 balatro.025060.xyz）
      // 会被拦（"both async and sync fetching of the wasm failed"）；提供
      // wasmBinary 后 emscripten 优先用它，两种环境都成立且免去 base64 解码。
      fetch('engine/love.wasm', { cache: 'no-cache' }).then(function (r) {
        if (!r.ok) throw new Error('love.wasm HTTP ' + r.status);
        return r.arrayBuffer();
      }).then(function (wb) {
        Module.wasmBinary = new Uint8Array(wb);
        var s = document.createElement('script');
        s.type = 'text/javascript';
        s.src = 'engine/love.min.js';
        s.async = true;
        s.onerror = function () { fail(t('common.errEngine')); };
        s.onload = function () {
          serverSyncReady.then(function () {
            try {
              window.Love(Module);
            } catch (e) {
              fail(e && e.message ? e.message : String(e));
            }
          });
        };
        document.body.appendChild(s);
      }).catch(function (err) {
        fail(err && err.message ? err.message : String(err));
      });
    }).catch(function (err) {
      fail(err && err.message ? err.message : String(err));
    });
  }

  start();
})();
