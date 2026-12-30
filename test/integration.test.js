import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, test } from 'node:test';

import { createApplication } from '../src/main.js';
import {
  EMPTY_SAVE,
  revisionOf,
} from '../src/domain/entities/save-snapshot.js';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'balatro-local-server-test-'));

// 不传 BALATRO_WEB_DIR：验证默认静态目录 <repo>/public
const app = createApplication({
  env: {
    BALATRO_DATA_DIR: dataDir,
    BALATRO_LISTEN: '127.0.0.1',
    BALATRO_PORT: '0',
  },
});
const { port } = await app.server.start();
const base = `http://127.0.0.1:${port}`;

after(async () => {
  await app.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

async function call(method, pathname, { json, body, headers = {} } = {}) {
  const init = { method, headers: { ...headers } };
  if (json !== undefined) {
    init.body = JSON.stringify(json);
    if (init.headers['Content-Type'] === undefined) init.headers['Content-Type'] = 'application/json';
  }
  if (body !== undefined) init.body = body;
  const response = await fetch(base + pathname, init);
  const raw = Buffer.from(await response.arrayBuffer());
  let parsed = null;
  const type = response.headers.get('content-type') || '';
  if (type.includes('application/json')) {
    try {
      parsed = JSON.parse(raw.toString('utf8'));
    } catch {
      parsed = null;
    }
  }
  return { status: response.status, headers: response.headers, raw, json: parsed };
}

const encodeSave = (files) => Buffer.from(JSON.stringify({ version: 1, files }), 'utf8');
const b64 = (text) => Buffer.from(text, 'utf8').toString('base64');

describe('GET /api/local/status', () => {
  test('返回服务标识、版本与响应头', async () => {
    const res = await call('GET', '/api/local/status');
    assert.equal(res.status, 200);
    assert.deepEqual(res.json, { ok: true, local: true, version: '0.2', save: true });
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.match(res.headers.get('content-type'), /^application\/json; charset=utf-8/);
  });
});

describe('/api/local/leaderboard', () => {
  test('提交成绩：最佳覆盖、低分忽略、作弊档跳过', async () => {
    const first = await call('POST', '/api/local/leaderboard', {
      json: {
        name: '闪电企鹅357', score: 1450, ante: 3, dollars: 20, rounds: 9,
        deck: '红牌组', win: false, date: '2026-12-30T10:00:00Z', slot: 1,
        profile_name: 'P1', all_unlocked: false, cid: 'bal-0001',
      },
    });
    assert.equal(first.status, 200);
    assert.deepEqual(first.json, { ok: true, rank: 1, best: 1450, improved: true });

    const lower = await call('POST', '/api/local/leaderboard', {
      json: { name: '闪电企鹅357', score: 500, ante: 1, all_unlocked: false },
    });
    assert.equal(lower.status, 200);
    assert.deepEqual(lower.json, { ok: true, rank: 1, best: 1450, improved: false });

    const cheat = await call('POST', '/api/local/leaderboard', {
      json: { name: '幻影猎豹111', score: 99999, all_unlocked: true },
    });
    assert.equal(cheat.status, 200);
    assert.deepEqual(cheat.json, { ok: true, skipped: true });

    const second = await call('POST', '/api/local/leaderboard', {
      json: {
        name: '烈焰雄鹰222', score: 3000, ante: 5, dollars: 50, rounds: 20,
        deck: '黄牌组', win: true, date: '2026-12-30T13:00:00Z', slot: 1,
        profile_name: 'P2', all_unlocked: false,
      },
    });
    assert.deepEqual(second.json, { ok: true, rank: 1, best: 3000, improved: true });
  });

  test('读取榜单：按分数降序、字段映射、作弊档不在榜', async () => {
    const res = await call('GET', '/api/local/leaderboard');
    assert.equal(res.status, 200);
    assert.equal(res.json.ok, true);
    assert.equal(res.json.total, 2);
    assert.deepEqual(res.json.top, [
      {
        name: '烈焰雄鹰222', score: 3000, ante: 5, dollars: 50, rounds: 20,
        deck: '黄牌组', win: true, date: '2026-12-30T13:00:00Z', slot: 1, profile_name: 'P2',
      },
      {
        name: '闪电企鹅357', score: 1450, ante: 3, dollars: 20, rounds: 9,
        deck: '红牌组', win: false, date: '2026-12-30T10:00:00Z', slot: 1, profile_name: 'P1',
      },
    ]);
  });

  test('非法输入与跨站写请求', async () => {
    const badName = await call('POST', '/api/local/leaderboard', { json: { name: '', score: 1 } });
    assert.equal(badName.status, 400);
    assert.deepEqual(badName.json, { ok: false, error: 'name required' });

    const badScore = await call('POST', '/api/local/leaderboard', { json: { name: 'x', score: 'abc' } });
    assert.equal(badScore.status, 400);
    assert.deepEqual(badScore.json, { ok: false, error: 'invalid score' });

    const crossSite = await call('POST', '/api/local/leaderboard', {
      json: { name: 'evil', score: 1 },
      headers: { 'Sec-Fetch-Site': 'cross-site' },
    });
    assert.equal(crossSite.status, 403);
    assert.deepEqual(crossSite.json, { ok: false, error: 'forbidden' });

    const invalidJson = await call('POST', '/api/local/leaderboard', {
      body: 'not json', headers: { 'Content-Type': 'application/json' },
    });
    assert.equal(invalidJson.status, 400);
    assert.deepEqual(invalidJson.json, { ok: false, error: 'invalid json' });

    const arrayBody = await call('POST', '/api/local/leaderboard', { json: [1, 2] });
    assert.equal(arrayBody.status, 400);
    assert.deepEqual(arrayBody.json, { ok: false, error: 'invalid json' });

    const tooLarge = await call('POST', '/api/local/leaderboard', {
      body: Buffer.alloc(64 * 1024 + 1, 0x61),
      headers: { 'Content-Type': 'application/json' },
    });
    assert.equal(tooLarge.status, 413);
    assert.deepEqual(tooLarge.json, { ok: false, error: 'too large' });
  });

  test('未知接口与方法', async () => {
    const unknown = await call('GET', '/api/local/nope');
    assert.equal(unknown.status, 404);
    assert.deepEqual(unknown.json, { ok: false, error: 'not found' });

    const postSave = await call('POST', '/api/local/save', { json: {} });
    assert.equal(postSave.status, 404);
    const putBoard = await call('PUT', '/api/local/leaderboard', { json: {} });
    assert.equal(putBoard.status, 404);
  });
});

describe('/api/local/progress', () => {
  test('提交与读取进度榜（白名单清洗、完成度排序）', async () => {
    const a = await call('POST', '/api/local/progress', {
      json: {
        name: '闪电企鹅357',
        cid: 'bal-0001',
        progress: {
          discovered: { h: 19, o: 340 },
          challenges: { h: 0, o: 20 },
          joker_stickers: { h: 2, o: 150 },
          deck_stakes: { h: 1, o: 120 },
        },
        slot: 1,
        profile_name: 'P1',
        all_unlocked: false,
        synced_at: '2026-12-30T10:00:00Z',
      },
    });
    assert.equal(a.status, 200);
    assert.deepEqual(a.json, { ok: true });

    const cheat = await call('POST', '/api/local/progress', {
      json: { name: '幻影猎豹111', progress: { discovered: { h: 1, o: 1 } }, all_unlocked: true },
    });
    assert.deepEqual(cheat.json, { ok: true, skipped: true });

    await call('POST', '/api/local/progress', {
      json: {
        name: '烈焰雄鹰222',
        progress: {
          discovered: { h: 170, o: 340 },
          challenges: { h: 10, o: 20 },
          joker_stickers: { h: 75, o: 150 },
          deck_stakes: { h: 60, o: 120 },
        },
      },
    });
    await call('POST', '/api/local/progress', {
      json: {
        name: '零分玩家',
        progress: { discovered: { h: -5, o: 'x' }, extra: { h: 999, o: 999 } },
      },
    });

    const res = await call('GET', '/api/local/progress');
    assert.equal(res.status, 200);
    assert.equal(res.json.ok, true);
    assert.equal(res.json.players.length, 3);
    assert.deepEqual(res.json.players.map((p) => p.name), ['烈焰雄鹰222', '闪电企鹅357', '零分玩家']);
    assert.equal(res.json.players[0].pct, 50);
    assert.ok(Math.abs(res.json.players[1].pct - (100 * 22) / 630) < 1e-9);
    assert.equal(res.json.players[2].pct, 0);
    assert.deepEqual(res.json.players[1].progress.discovered, { h: 19, o: 340 });
    assert.equal('extra' in res.json.players[2].progress, false);
    assert.equal(res.json.players[1].synced_at, '2026-12-30T10:00:00Z');
  });

  test('校验失败与跨站写请求', async () => {
    const noProgress = await call('POST', '/api/local/progress', { json: { name: 'a' } });
    assert.equal(noProgress.status, 400);
    assert.deepEqual(noProgress.json, { ok: false, error: 'progress required' });

    const noName = await call('POST', '/api/local/progress', { json: { name: '', progress: {} } });
    assert.equal(noName.status, 400);
    assert.deepEqual(noName.json, { ok: false, error: 'name required' });

    const crossSite = await call('POST', '/api/local/progress', {
      json: { name: 'a', progress: {} },
      headers: { 'Sec-Fetch-Site': 'cross-site' },
    });
    assert.equal(crossSite.status, 403);
  });
});

describe('/api/local/save', () => {
  const etag0 = revisionOf(EMPTY_SAVE);
  const payload1 = encodeSave({ 'settings.jkr': b64('hello'), '1/profile.jkr': b64('profile-data') });
  const etag1 = revisionOf(payload1);

  test('初始为空快照，带 ETag', async () => {
    const res = await call('GET', '/api/local/save');
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('etag'), etag0);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.deepEqual(res.raw, EMPTY_SAVE);
  });

  test('If-Match / Content-Type / 空请求体 / 跨站校验', async () => {
    const noIfMatch = await call('PUT', '/api/local/save', {
      body: payload1, headers: { 'Content-Type': 'application/json' },
    });
    assert.equal(noIfMatch.status, 428);
    assert.deepEqual(noIfMatch.json, { ok: false, error: 'If-Match required' });

    const wrongType = await call('PUT', '/api/local/save', {
      body: payload1, headers: { 'Content-Type': 'text/plain', 'If-Match': etag0 },
    });
    assert.equal(wrongType.status, 415);
    assert.deepEqual(wrongType.json, { ok: false, error: 'unsupported media type' });

    const empty = await call('PUT', '/api/local/save', {
      body: Buffer.alloc(0), headers: { 'Content-Type': 'application/json', 'If-Match': etag0 },
    });
    assert.equal(empty.status, 400);
    assert.deepEqual(empty.json, { ok: false, error: 'invalid save data' });

    const crossSite = await call('PUT', '/api/local/save', {
      body: payload1, headers: { 'Content-Type': 'application/json', 'If-Match': etag0, 'Sec-Fetch-Site': 'cross-site' },
    });
    assert.equal(crossSite.status, 403);
    assert.deepEqual(crossSite.json, { ok: false, error: 'forbidden' });

    const wrongEtag = await call('PUT', '/api/local/save', {
      body: payload1, headers: { 'Content-Type': 'application/json', 'If-Match': '"deadbeef"' },
    });
    assert.equal(wrongEtag.status, 412);
    assert.deepEqual(wrongEtag.json, { ok: false, error: 'conflict' });
  });

  test('成功写入 → 204 + 新 ETag，读取一致，同内容重试幂等', async () => {
    const saved = await call('PUT', '/api/local/save', {
      body: payload1, headers: { 'Content-Type': 'application/json; charset=utf-8', 'If-Match': etag0 },
    });
    assert.equal(saved.status, 204);
    assert.equal(saved.headers.get('etag'), etag1);
    assert.equal(saved.raw.length, 0);

    const read = await call('GET', '/api/local/save');
    assert.equal(read.headers.get('etag'), etag1);
    assert.deepEqual(read.raw, payload1);

    const retry = await call('PUT', '/api/local/save', {
      body: payload1, headers: { 'Content-Type': 'application/json', 'If-Match': etag0 },
    });
    assert.equal(retry.status, 204);
    assert.equal(retry.headers.get('etag'), etag1);
  });

  test('过期版本 + 新内容 → 412 且不覆盖', async () => {
    const payload2 = encodeSave({ 'settings.jkr': b64('other') });
    const conflict = await call('PUT', '/api/local/save', {
      body: payload2, headers: { 'Content-Type': 'application/json', 'If-Match': etag0 },
    });
    assert.equal(conflict.status, 412);
    assert.deepEqual(conflict.json, { ok: false, error: 'conflict' });

    const read = await call('GET', '/api/local/save');
    assert.equal(read.headers.get('etag'), etag1);
    assert.deepEqual(read.raw, payload1);
  });

  test('非法存档数据 → 400，超大 → 413', async () => {
    const badCases = [
      Buffer.from('not json'),
      Buffer.from([0xff, 0xfe, 0xfd]),
      Buffer.from('{"version":2,"files":{}}'),
      encodeSave({ '../evil': b64('x') }),
      encodeSave({ '/abs.jkr': b64('x') }),
      encodeSave({ 'ok.jkr': '!!!' }),
      encodeSave({ 'ok.jkr': 'abc' }),
      encodeSave({ 'ok.jkr': 123 }),
      encodeSave(Object.fromEntries(Array.from({ length: 129 }, (_, i) => [`${i}.jkr`, '']))),
    ];
    for (const body of badCases) {
      const res = await call('PUT', '/api/local/save', {
        body, headers: { 'Content-Type': 'application/json', 'If-Match': etag1 },
      });
      assert.equal(res.status, 400);
      assert.deepEqual(res.json, { ok: false, error: 'invalid save data' });
    }

    const tooLarge = await call('PUT', '/api/local/save', {
      body: Buffer.alloc(8 * 1024 * 1024 + 1, 0x20),
      headers: { 'Content-Type': 'application/json', 'If-Match': etag1 },
    });
    assert.equal(tooLarge.status, 413);
    assert.deepEqual(tooLarge.json, { ok: false, error: 'too large' });

    // 数据未被非法请求改动
    const read = await call('GET', '/api/local/save');
    assert.equal(read.headers.get('etag'), etag1);
  });

  test('用最新 ETag 写入新内容成功', async () => {
    const payload3 = encodeSave({ 'settings.jkr': b64('v3'), '1/save.jkr': b64('save-v3') });
    const saved = await call('PUT', '/api/local/save', {
      body: payload3, headers: { 'Content-Type': 'application/json', 'If-Match': etag1 },
    });
    assert.equal(saved.status, 204);
    assert.equal(saved.headers.get('etag'), revisionOf(payload3));
    const read = await call('GET', '/api/local/save');
    assert.equal(read.headers.get('etag'), revisionOf(payload3));
  });
});

describe('静态站点', () => {
  test('首页、MIME 类型与缓存头', async () => {
    const home = await call('GET', '/');
    assert.equal(home.status, 200);
    assert.equal(home.headers.get('content-type'), 'text/html; charset=utf-8');
    assert.equal(home.headers.get('cache-control'), 'no-cache');
    assert.equal(home.headers.get('x-content-type-options'), 'nosniff');
    assert.ok(home.raw.length > 0);

    const wasm = await call('GET', '/11.5/love.wasm');
    assert.equal(wasm.status, 200);
    assert.equal(wasm.headers.get('content-type'), 'application/wasm');
    assert.ok(Number(wasm.headers.get('content-length')) > 1_000_000);

    const love = await call('GET', '/game.love');
    assert.equal(love.status, 200);
    assert.equal(love.headers.get('content-type'), 'application/octet-stream');

    const css = await call('GET', '/style.css');
    assert.equal(css.status, 200);
    assert.equal(css.headers.get('content-type'), 'text/css; charset=utf-8');

    const script = await call('GET', '/server_sync.js');
    assert.equal(script.status, 200);
    assert.equal(script.headers.get('content-type'), 'text/javascript; charset=utf-8');

    const font = await call('GET', '/fonts/balatro-cjk.ttf');
    assert.equal(font.status, 200);
    assert.equal(font.headers.get('content-type'), 'font/ttf');
  });

  test('HEAD 返回头不带响应体', async () => {
    const res = await call('HEAD', '/');
    assert.equal(res.status, 200);
    assert.equal(res.raw.length, 0);
    assert.ok(Number(res.headers.get('content-length')) > 0);
  });

  test('屏蔽点文件、敏感文件/目录、目录列表与路径穿越', async () => {
    const blocked = [
      '/.gitignore',
      '/Dockerfile',
      '/dockerfile',
      '/src/main.js',
      '/package.json',
      '/package-lock.json',
      '/test/integration.test.js',
      '/data/balatro.db',
      '/fonts/',
      '/fonts',
      '/nope.txt',
      '/..%2f..%2fetc%2fpasswd',
      '/%2e%2e/%2e%2e/etc/passwd',
    ];
    for (const pathname of blocked) {
      const res = await call('GET', pathname);
      assert.equal(res.status, 404, `${pathname} 应返回 404`);
    }
  });

  test('非 GET/HEAD 的静态路径返回 405', async () => {
    const res = await call('POST', '/index.html', { body: 'x' });
    assert.equal(res.status, 405);
  });
});

describe('持久化', () => {
  test('重启（同一数据目录的新实例）后榜单与存档仍在', async () => {
    const second = createApplication({
      env: {
        BALATRO_DATA_DIR: dataDir,
        BALATRO_LISTEN: '127.0.0.1',
        BALATRO_PORT: '0',
      },
    });
    const started = await second.server.start();
    try {
      const secondBase = `http://127.0.0.1:${started.port}`;
      const board = await (await fetch(`${secondBase}/api/local/leaderboard`)).json();
      assert.equal(board.total, 2);
      assert.equal(board.top[0].name, '烈焰雄鹰222');

      const progress = await (await fetch(`${secondBase}/api/local/progress`)).json();
      assert.equal(progress.players.length, 3);

      const save = await fetch(`${secondBase}/api/local/save`);
      const expected = encodeSave({ 'settings.jkr': b64('v3'), '1/save.jkr': b64('save-v3') });
      assert.equal(save.headers.get('etag'), revisionOf(expected));
      assert.deepEqual(Buffer.from(await save.arrayBuffer()), expected);
    } finally {
      await second.close();
    }
  });
});
