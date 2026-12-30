/*
 * save_sync.js — 存档落盘（内存文件系统 → IndexedDB）。
 *
 * love.js 把 love.filesystem 的读写放在内存文件系统里，只有 FS.syncfs(false) 才写回
 * IndexedDB。love.js 自身只在页面 beforeunload 时写回；飞牛应用窗口是 iframe，关窗时
 * iframe 被直接移除，只派发 pagehide（实测），存档从未落盘——每次重进都是新档。
 *
 * 这里负责：
 *   1. 游戏每写/删一个存档文件（web_patches.lua → run.js 的 fs-dirty 桥 → notify()），
 *      合并同一批写入后立即写回；
 *   2. pagehide、页面切到后台时，有待写数据就立刻再写一次；
 *   3. 写回失败保留待写标记并重试。
 * love.js 补丁（tools/patch_lovejs.py）把它的 10 秒定时器也改成了写回方向，作为兜底。
 */
(function () {
  // 一次保存里 settings/profile/save 等文件是在同一次调用中连续写完的，只需把这一批合并成
  // 一次写回；间隔越短，"刚保存就关窗"来不及落盘的窗口越小
  var DEBOUNCE_MS = 50;
  var RETRY_MS = 2000;
  var RETRY_MAX = 5;

  var pending = false; // 有尚未写回的写入
  var timer = 0;       // 防抖 / 重试定时器
  var inFlight = false;
  var failures = 0;
  var fallbackWarned = false;
  var stats = { flushed: 0, failed: 0, lastError: '' }; // 诊断 / 验收用

  function schedule(ms, reason) {
    if (!timer) timer = setTimeout(function () { timer = 0; flush(reason); }, ms);
  }

  // 调用 love.js 的写回。打过补丁的 love.min.js 导出 Module.FS，能拿到回调；
  // 没打补丁时退回派发合成的 beforeunload——love.js 在该事件里做的也是 syncfs(false)。
  function requestSync(done) {
    var M = window.Module;
    if (M && M.FS && M.FS.syncfs) {
      M.FS.syncfs(false, done);
      return;
    }
    if (!fallbackWarned) {
      fallbackWarned = true;
      console.warn('[save] love.min.js 未导出 Module.FS（需要跑 tools/patch_lovejs.py），改用合成 beforeunload 触发写回');
    }
    window.dispatchEvent(new Event('beforeunload'));
    done(null);
  }

  function onFailed(reason, err) {
    pending = true;
    failures++;
    stats.failed++;
    stats.lastError = String((err && err.message) || err);
    console.error('[save] 存档写回 IndexedDB 失败（' + reason + '）：' + stats.lastError);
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
        if (pending) schedule(DEBOUNCE_MS, 'follow-up'); // 写回期间又有新写入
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
