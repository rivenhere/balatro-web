import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, test } from 'bun:test';

import { createApplication } from '../src/main.js';
import {
  EMPTY_SAVE,
  revisionOf,
} from '../src/domain/entities/save-snapshot.js';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'balatro-local-server-test-'));

// Omit --web-dir: verify the default static directory <repo>/public
const app = createApplication({
  argv: ['--data-dir', dataDir, '--host', '127.0.0.1', '--port', '0'],
});
const { port } = await app.server.start();
const base = `http://127.0.0.1:${port}`;

afterAll(async () => {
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
  test('returns service identity, version, and response headers', async () => {
    const res = await call('GET', '/api/local/status');
    assert.equal(res.status, 200);
    assert.deepEqual(res.json, {
      ok: true, local: true, version: '1.0', save: true, reg_mode: 'open', delete_grace_days: 7,
      rename_cooldown_days: 7, online_board_enabled: true, ticket_email_enabled: false, smtp_configured: false, account: null,
    });
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.match(res.headers.get('content-type'), /^application\/json; charset=utf-8/);
    assert.match(res.headers.get('content-security-policy'), /default-src 'self'/);
    assert.equal(res.headers.get('x-frame-options'), 'DENY');
  });
});

describe('/api/local/leaderboard', () => {
  test('submit score: best wins, lower scores ignored, cheat profiles skipped', async () => {
    const first = await call('POST', '/api/local/leaderboard', {
      json: {
        name: 'LightningPenguin357', score: 1450, ante: 3, dollars: 20, rounds: 9,
        deck: 'RedDeck', win: false, date: '2026-12-30T10:00:00Z', slot: 1,
        profile_name: 'P1', all_unlocked: false, cid: 'bal-0001',
      },
    });
    assert.equal(first.status, 200);
    assert.deepEqual(first.json, { ok: true, rank: 1, best: 1450, improved: true });

    const lower = await call('POST', '/api/local/leaderboard', {
      json: { name: 'LightningPenguin357', score: 500, ante: 1, all_unlocked: false },
    });
    assert.equal(lower.status, 200);
    assert.deepEqual(lower.json, { ok: true, rank: 1, best: 1450, improved: false });

    const cheat = await call('POST', '/api/local/leaderboard', {
      json: { name: 'PhantomCheetah111', score: 99999, all_unlocked: true },
    });
    assert.equal(cheat.status, 200);
    assert.deepEqual(cheat.json, { ok: true, skipped: true });

    const second = await call('POST', '/api/local/leaderboard', {
      json: {
        name: 'BlazeEagle222', score: 3000, ante: 5, dollars: 50, rounds: 20,
        deck: 'YellowDeck', win: true, date: '2026-12-30T13:00:00Z', slot: 1,
        profile_name: 'P2', all_unlocked: false,
      },
    });
    assert.deepEqual(second.json, { ok: true, rank: 1, best: 3000, improved: true });
  });

  test('read leaderboard: sorted by score desc, fields mapped, cheat profiles excluded', async () => {
    const res = await call('GET', '/api/local/leaderboard');
    assert.equal(res.status, 200);
    assert.equal(res.json.ok, true);
    assert.equal(res.json.total, 2);
    assert.deepEqual(res.json.top, [
      {
        name: 'BlazeEagle222', score: 3000, ante: 5, dollars: 50, rounds: 20,
        deck: 'YellowDeck', win: true, date: '2026-12-30T13:00:00Z', slot: 1, profile_name: 'P2',
      },
      {
        name: 'LightningPenguin357', score: 1450, ante: 3, dollars: 20, rounds: 9,
        deck: 'RedDeck', win: false, date: '2026-12-30T10:00:00Z', slot: 1, profile_name: 'P1',
      },
    ]);
  });

  test('invalid input and cross-site write requests', async () => {
    const badName = await call('POST', '/api/local/leaderboard', { json: { name: '', score: 1 } });
    assert.equal(badName.status, 400);
    assert.deepEqual(badName.json, { ok: false, error: 'invalid request' });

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

  test('unknown endpoints and methods', async () => {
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
  test('submit and read progress board (whitelist sanitizing, completion sorting)', async () => {
    const a = await call('POST', '/api/local/progress', {
      json: {
        name: 'LightningPenguin357',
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
      json: { name: 'PhantomCheetah111', progress: { discovered: { h: 1, o: 1 } }, all_unlocked: true },
    });
    assert.deepEqual(cheat.json, { ok: true, skipped: true });

    await call('POST', '/api/local/progress', {
      json: {
        name: 'BlazeEagle222',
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
        name: 'ZeroPlayer',
        progress: { discovered: { h: -5, o: 'x' }, extra: { h: 999, o: 999 } },
      },
    });

    const res = await call('GET', '/api/local/progress');
    assert.equal(res.status, 200);
    assert.equal(res.json.ok, true);
    assert.equal(res.json.players.length, 3);
    assert.deepEqual(res.json.players.map((p) => p.name), ['BlazeEagle222', 'LightningPenguin357', 'ZeroPlayer']);
    assert.equal(res.json.players[0].pct, 50);
    assert.ok(Math.abs(res.json.players[1].pct - (100 * 22) / 630) < 1e-9);
    assert.equal(res.json.players[2].pct, 0);
    assert.deepEqual(res.json.players[1].progress.discovered, { h: 19, o: 340 });
    assert.equal('extra' in res.json.players[2].progress, false);
    assert.equal(res.json.players[1].synced_at, '2026-12-30T10:00:00Z');
  });

  test('validation failures and cross-site write requests', async () => {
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
  const payload1 = encodeSave({ 'profile.jkr': b64('profile-data'), 'save.jkr': b64('run') });
  const etag1 = revisionOf(payload1);
  const payload2 = encodeSave({ 'profile.jkr': b64('other') });
  const slot2Payload = encodeSave({ 'profile.jkr': b64('p2') });
  const sharedPayload = encodeSave({ 'settings.jkr': b64('hello') });
  const sharedEtag = revisionOf(sharedPayload);

  test('initially four empty slot snapshots, each with an ETag', async () => {
    const res = await call('GET', '/api/local/save');
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.equal(res.headers.get('etag'), null);
    assert.equal(res.json.version, 2);
    assert.deepEqual(Object.keys(res.json.slots).sort(), ['0', '1', '2', '3']);
    for (const slot of ['0', '1', '2', '3']) {
      assert.deepEqual(res.json.slots[slot], { etag: etag0, files: {} });
    }
  });

  test('If-Match / Content-Type / slot / empty body / cross-site checks', async () => {
    const noIfMatch = await call('PUT', '/api/local/save/1', {
      body: payload1, headers: { 'Content-Type': 'application/json' },
    });
    assert.equal(noIfMatch.status, 428);
    assert.deepEqual(noIfMatch.json, { ok: false, error: 'If-Match required' });

    const wrongType = await call('PUT', '/api/local/save/1', {
      body: payload1, headers: { 'Content-Type': 'text/plain', 'If-Match': etag0 },
    });
    assert.equal(wrongType.status, 415);
    assert.deepEqual(wrongType.json, { ok: false, error: 'unsupported media type' });

    for (const badSlot of ['4', '-1', 'x', '01']) {
      const res = await call('PUT', `/api/local/save/${badSlot}`, {
        body: payload1, headers: { 'Content-Type': 'application/json', 'If-Match': etag0 },
      });
      assert.equal(res.status, 400, `slot ${badSlot} should return 400`);
      assert.deepEqual(res.json, { ok: false, error: 'invalid slot' });
    }

    const empty = await call('PUT', '/api/local/save/1', {
      body: Buffer.alloc(0), headers: { 'Content-Type': 'application/json', 'If-Match': etag0 },
    });
    assert.equal(empty.status, 400);
    assert.deepEqual(empty.json, { ok: false, error: 'invalid save data' });

    const crossSite = await call('PUT', '/api/local/save/1', {
      body: payload1, headers: { 'Content-Type': 'application/json', 'If-Match': etag0, 'Sec-Fetch-Site': 'cross-site' },
    });
    assert.equal(crossSite.status, 403);
    assert.deepEqual(crossSite.json, { ok: false, error: 'forbidden' });

    const wrongEtag = await call('PUT', '/api/local/save/1', {
      body: payload1, headers: { 'Content-Type': 'application/json', 'If-Match': '"deadbeef"' },
    });
    assert.equal(wrongEtag.status, 412);
    assert.deepEqual(wrongEtag.json, { ok: false, error: 'conflict' });
  });

  test('successful write → 204 + new ETag, reads match, same-content retry is idempotent', async () => {
    const saved = await call('PUT', '/api/local/save/1', {
      body: payload1, headers: { 'Content-Type': 'application/json; charset=utf-8', 'If-Match': etag0 },
    });
    assert.equal(saved.status, 204);
    assert.equal(saved.headers.get('etag'), etag1);
    assert.equal(saved.raw.length, 0);

    const read = await call('GET', '/api/local/save');
    assert.equal(read.json.slots['1'].etag, etag1);
    assert.deepEqual(read.json.slots['1'].files, {
      'profile.jkr': b64('profile-data'),
      'save.jkr': b64('run'),
    });
    // Other slots are unaffected
    assert.deepEqual(read.json.slots['0'], { etag: etag0, files: {} });
    assert.deepEqual(read.json.slots['2'], { etag: etag0, files: {} });
    assert.deepEqual(read.json.slots['3'], { etag: etag0, files: {} });

    const retry = await call('PUT', '/api/local/save/1', {
      body: payload1, headers: { 'Content-Type': 'application/json', 'If-Match': etag0 },
    });
    assert.equal(retry.status, 204);
    assert.equal(retry.headers.get('etag'), etag1);
  });

  test('stale version + new content → 412 without overwriting; slots write independently', async () => {
    const conflict = await call('PUT', '/api/local/save/1', {
      body: payload2, headers: { 'Content-Type': 'application/json', 'If-Match': etag0 },
    });
    assert.equal(conflict.status, 412);
    assert.deepEqual(conflict.json, { ok: false, error: 'conflict' });

    const read = await call('GET', '/api/local/save');
    assert.equal(read.json.slots['1'].etag, etag1);
    assert.deepEqual(read.json.slots['1'].files, {
      'profile.jkr': b64('profile-data'),
      'save.jkr': b64('run'),
    });

    // Slot 2 writes independently with an empty ETag
    const saved2 = await call('PUT', '/api/local/save/2', {
      body: slot2Payload, headers: { 'Content-Type': 'application/json', 'If-Match': etag0 },
    });
    assert.equal(saved2.status, 204);
    assert.equal(saved2.headers.get('etag'), revisionOf(slot2Payload));

    // Writing slot 2 does not affect slot 1's revision: slot 1 still conflicts with its old ETag
    const stillConflict = await call('PUT', '/api/local/save/1', {
      body: payload2, headers: { 'Content-Type': 'application/json', 'If-Match': etag0 },
    });
    assert.equal(stillConflict.status, 412);

    // Shared slot 0 (root files like settings.jkr) is independent too
    const shared = await call('PUT', '/api/local/save/0', {
      body: sharedPayload, headers: { 'Content-Type': 'application/json', 'If-Match': etag0 },
    });
    assert.equal(shared.status, 204);
    assert.equal(shared.headers.get('etag'), sharedEtag);

    const after = await call('GET', '/api/local/save');
    assert.deepEqual(after.json.slots['0'], { etag: sharedEtag, files: { 'settings.jkr': b64('hello') } });
    assert.equal(after.json.slots['1'].etag, etag1);
    assert.deepEqual(after.json.slots['2'], {
      etag: revisionOf(slot2Payload), files: { 'profile.jkr': b64('p2') },
    });
    assert.deepEqual(after.json.slots['3'], { etag: etag0, files: {} });
  });

  test('invalid save data → 400, too large → 413', async () => {
    const badCases = [
      Buffer.from('not json'),
      Buffer.from([0xff, 0xfe, 0xfd]),
      Buffer.from('{"version":2,"files":{}}'),
      encodeSave({ '../evil': b64('x') }),
      encodeSave({ '/abs.jkr': b64('x') }),
      // Slot snapshots must not carry a 1/ 2/ 3/ prefix
      encodeSave({ '1/profile.jkr': b64('x') }),
      encodeSave({ '2/save.jkr': b64('x') }),
      encodeSave({ 'ok.jkr': '!!!' }),
      encodeSave({ 'ok.jkr': 'abc' }),
      encodeSave({ 'ok.jkr': 123 }),
      encodeSave(Object.fromEntries(Array.from({ length: 129 }, (_, i) => [`${i}.jkr`, '']))),
    ];
    for (const body of badCases) {
      const res = await call('PUT', '/api/local/save/1', {
        body, headers: { 'Content-Type': 'application/json', 'If-Match': etag1 },
      });
      assert.equal(res.status, 400);
      assert.deepEqual(res.json, { ok: false, error: 'invalid save data' });
    }

    const tooLarge = await call('PUT', '/api/local/save/1', {
      body: Buffer.alloc(8 * 1024 * 1024 + 1, 0x20),
      headers: { 'Content-Type': 'application/json', 'If-Match': etag1 },
    });
    assert.equal(tooLarge.status, 413);
    assert.deepEqual(tooLarge.json, { ok: false, error: 'too large' });

    // Data was not modified by invalid requests
    const read = await call('GET', '/api/local/save');
    assert.equal(read.json.slots['1'].etag, etag1);
  });

  test('writing new content with the latest ETag succeeds', async () => {
    const payload3 = encodeSave({ 'profile.jkr': b64('v3') });
    const saved = await call('PUT', '/api/local/save/1', {
      body: payload3, headers: { 'Content-Type': 'application/json', 'If-Match': etag1 },
    });
    assert.equal(saved.status, 204);
    assert.equal(saved.headers.get('etag'), revisionOf(payload3));
    const read = await call('GET', '/api/local/save');
    assert.equal(read.json.slots['1'].etag, revisionOf(payload3));
    assert.deepEqual(read.json.slots['1'].files, { 'profile.jkr': b64('v3') });
  });
});

describe('static site', () => {
  test('index page, MIME types, and cache headers', async () => {
    const home = await call('GET', '/');
    assert.equal(home.status, 200);
    assert.equal(home.headers.get('content-type'), 'text/html; charset=utf-8');
    assert.equal(home.headers.get('cache-control'), 'no-cache');
    assert.equal(home.headers.get('x-content-type-options'), 'nosniff');
    assert.ok(home.raw.length > 0);

    const wasm = await call('GET', '/game/engine/love.wasm');
    assert.equal(wasm.status, 200);
    assert.equal(wasm.headers.get('content-type'), 'application/wasm');
    assert.ok(Number(wasm.headers.get('content-length')) > 1_000_000);

    // game.love is a user-supplied copyrighted asset and not committed; only check static serving and MIME when present locally
    const lovePath = path.join(import.meta.dir, '..', 'public', 'game', 'love', 'game.love');
    if (fs.existsSync(lovePath)) {
      const love = await call('GET', '/game/love/game.love');
      assert.equal(love.status, 200);
      assert.equal(love.headers.get('content-type'), 'application/octet-stream');
    }

    const css = await call('GET', '/game/css/style.css');
    assert.equal(css.status, 200);
    assert.equal(css.headers.get('content-type'), 'text/css; charset=utf-8');

    const script = await call('GET', '/game/js/server_sync.js');
    assert.equal(script.status, 200);
    assert.equal(script.headers.get('content-type'), 'text/javascript; charset=utf-8');

    const siteFeedback = await call('GET', '/game/js/site_feedback.js');
    assert.equal(siteFeedback.status, 200);
    assert.equal(siteFeedback.headers.get('content-type'), 'text/javascript; charset=utf-8');

    const main = await call('GET', '/game/js/main.js');
    assert.equal(main.status, 200);
    assert.equal(main.headers.get('content-type'), 'text/javascript; charset=utf-8');

    const font = await call('GET', '/shared/fonts/balatro-cjk.ttf');
    assert.equal(font.status, 200);
    assert.equal(font.headers.get('content-type'), 'font/ttf');

    const admin = await call('GET', '/admin/');
    assert.equal(admin.status, 200);
    assert.equal(admin.headers.get('content-type'), 'text/html; charset=utf-8');
    const adminApp = await call('GET', '/admin/app.js');
    assert.equal(adminApp.status, 200);
    assert.equal(adminApp.headers.get('content-type'), 'text/javascript; charset=utf-8');
    const adminNoSlash = await call('GET', '/admin');
    assert.equal(adminNoSlash.status, 200);
  });

  test('HEAD returns headers without a body', async () => {
    const res = await call('HEAD', '/');
    assert.equal(res.status, 200);
    assert.equal(res.raw.length, 0);
    assert.ok(Number(res.headers.get('content-length')) > 0);
  });

  test('blocks dotfiles, sensitive files/dirs, directory listing, and path traversal', async () => {
    const blocked = [
      '/.gitignore',
      '/Dockerfile',
      '/dockerfile',
      '/src/main.js',
      '/package.json',
      '/bun.lock',
      '/test/integration.test.js',
      '/data/balatro.db',
      '/shared/fonts/',
      '/shared/fonts',
      '/game/love/',
      '/game/love',
      '/nope.txt',
      '/..%2f..%2fetc%2fpasswd',
      '/%2e%2e/%2e%2e/etc/passwd',
    ];
    for (const pathname of blocked) {
      const res = await call('GET', pathname);
      assert.equal(res.status, 404, `${pathname} should return 404`);
    }
  });

  test('non-GET/HEAD requests to static paths return 405', async () => {
    const res = await call('POST', '/index.html', { body: 'x' });
    assert.equal(res.status, 405);
  });
});

describe('persistence', () => {
  test('leaderboard and saves persist across restart (new instance on the same data dir)', async () => {
    const second = createApplication({
      argv: ['--data-dir', dataDir, '--host', '127.0.0.1', '--port', '0'],
    });
    const started = await second.server.start();
    try {
      const secondBase = `http://127.0.0.1:${started.port}`;
      const board = await (await fetch(`${secondBase}/api/local/leaderboard`)).json();
      assert.equal(board.total, 2);
      assert.equal(board.top[0].name, 'BlazeEagle222');

      const progress = await (await fetch(`${secondBase}/api/local/progress`)).json();
      assert.equal(progress.players.length, 3);

      const save = await (await fetch(`${secondBase}/api/local/save`)).json();
      assert.equal(save.version, 2);
      const expectedShared = encodeSave({ 'settings.jkr': b64('hello') });
      const expectedSlot1 = encodeSave({ 'profile.jkr': b64('v3') });
      const expectedSlot2 = encodeSave({ 'profile.jkr': b64('p2') });
      assert.deepEqual(save.slots['0'], { etag: revisionOf(expectedShared), files: { 'settings.jkr': b64('hello') } });
      assert.deepEqual(save.slots['1'], { etag: revisionOf(expectedSlot1), files: { 'profile.jkr': b64('v3') } });
      assert.deepEqual(save.slots['2'], { etag: revisionOf(expectedSlot2), files: { 'profile.jkr': b64('p2') } });
      assert.deepEqual(save.slots['3'], { etag: revisionOf(EMPTY_SAVE), files: {} });
    } finally {
      await second.close();
    }
  });
});

describe('legacy database migration (single-row whole snapshot → per-slot)', () => {
  test('migrates a legacy single-row saves(id=1) into slots, once only', async () => {
    const legacyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'balatro-local-migrate-'));
    const { Database } = await import('bun:sqlite');
    const raw = new Database(path.join(legacyDir, 'balatro.db'));
    raw.exec(`CREATE TABLE saves (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      etag TEXT NOT NULL,
      payload BLOB NOT NULL,
      updated_at TEXT NOT NULL
    )`);
    const legacyPayload = encodeSave({
      'settings.jkr': b64('settings-v1'),
      'metrics.jkr': b64('metrics-v1'),
      '1/profile.jkr': b64('p1'),
      '1/save.jkr': b64('run1'),
      '2/profile.jkr': b64('p2'),
    });
    raw.prepare('INSERT INTO saves(id, etag, payload, updated_at) VALUES(1, ?, ?, ?)')
      .run(revisionOf(legacyPayload), legacyPayload, '2026-12-30T10:00:00Z');
    raw.close();

    const expectedShared = encodeSave({ 'metrics.jkr': b64('metrics-v1'), 'settings.jkr': b64('settings-v1') });
    const expectedSlot1 = encodeSave({ 'profile.jkr': b64('p1'), 'save.jkr': b64('run1') });
    const expectedSlot2 = encodeSave({ 'profile.jkr': b64('p2') });

    const check = async () => {
      const migrated = createApplication({
        argv: ['--data-dir', legacyDir, '--host', '127.0.0.1', '--port', '0'],
      });
      const started = await migrated.server.start();
      try {
        const res = await (await fetch(`http://127.0.0.1:${started.port}/api/local/save`)).json();
        assert.equal(res.version, 2);
        assert.deepEqual(res.slots['0'], { etag: revisionOf(expectedShared), files: { 'metrics.jkr': b64('metrics-v1'), 'settings.jkr': b64('settings-v1') } });
        assert.deepEqual(res.slots['1'], { etag: revisionOf(expectedSlot1), files: { 'profile.jkr': b64('p1'), 'save.jkr': b64('run1') } });
        assert.deepEqual(res.slots['2'], { etag: revisionOf(expectedSlot2), files: { 'profile.jkr': b64('p2') } });
        assert.deepEqual(res.slots['3'], { etag: revisionOf(EMPTY_SAVE), files: {} });
      } finally {
        await migrated.close();
      }
    };

    try {
      await check();
      await check(); // Reopening an already-migrated database does not migrate again
    } finally {
      // Windows: WAL/-shm handles can linger for a moment after close; retry the cleanup briefly
      for (let attempt = 0; ; attempt += 1) {
        try {
          fs.rmSync(legacyDir, { recursive: true, force: true });
          break;
        } catch (error) {
          if (attempt >= 10 || error.code !== 'EBUSY') throw error;
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
      }
    }
  });
});

describe('/api/local/session (local accounts)', () => {
  test('register -> per-uid save & board -> login/logout -> change-password -> deletion flow', async () => {
    // Register: nickname + password + session cookie (no recovery code)
    const PASS = 'alice-password-123';
    const reg = await call('POST', '/api/local/session/register', {
      json: { username: 'alice', nickname: 'Alice', email: 'alice@local.test', password: PASS },
    });
    assert.equal(reg.status, 201);
    assert.equal('recovery_code' in reg.json, false);
    assert.equal(reg.json.account.nickname, 'Alice');
    assert.equal(reg.json.account.uid !== undefined, true);
    const cookie = reg.headers.get('set-cookie').split(';')[0];
    assert.match(cookie, /^bl_session=/);
    assert.match(reg.headers.get('set-cookie'), /HttpOnly/);
    assert.match(reg.headers.get('set-cookie'), /SameSite=Strict/);

    // Session resolution
    const me = await call('GET', '/api/local/session', { headers: { Cookie: cookie } });
    assert.equal(me.status, 200);
    assert.equal(me.json.account.nickname, 'Alice');
    assert.equal(me.json.account.purge_at, null);
    const status = await call('GET', '/api/local/status', { headers: { Cookie: cookie } });
    assert.equal(status.json.account.nickname, 'Alice');
    assert.equal(status.json.reg_mode, 'open');

    // Saves become per-uid: the anonymous shared slots are not touched
    const anonBefore = await call('GET', '/api/local/save');
    const sharedSlot1 = JSON.stringify(anonBefore.json.slots['1'].files);
    const emptyGet = await call('GET', '/api/local/save', { headers: { Cookie: cookie } });
    assert.deepEqual(emptyGet.json.slots['1'].files, {});
    const etag = emptyGet.json.slots['1'].etag;
    const put = await call('PUT', '/api/local/save/1', {
      headers: { Cookie: cookie, 'If-Match': etag, 'Content-Type': 'application/json' },
      body: encodeSave({ 'profile.jkr': b64('alice-p1') }),
    });
    assert.equal(put.status, 204);
    // Second account write with the returned ETag must succeed against the stored (uid, slot) row
    const put2 = await call('PUT', '/api/local/save/1', {
      headers: { Cookie: cookie, 'If-Match': put.headers.get('etag'), 'Content-Type': 'application/json' },
      body: encodeSave({ 'profile.jkr': b64('alice-p2') }),
    });
    assert.equal(put2.status, 204);
    const anonGet = await call('GET', '/api/local/save');
    assert.equal(JSON.stringify(anonGet.json.slots['1'].files), sharedSlot1);
    const mineGet = await call('GET', '/api/local/save', { headers: { Cookie: cookie } });
    assert.deepEqual(mineGet.json.slots['1'].files, { 'profile.jkr': b64('alice-p2') });
    // Anonymous shared slot write does not affect the account slot
    const anonEtag = anonGet.json.slots['1'].etag;
    const anonPut = await call('PUT', '/api/local/save/1', {
      headers: { 'If-Match': anonEtag, 'Content-Type': 'application/json' },
      body: encodeSave({ 'profile.jkr': b64('shared-p1') }),
    });
    assert.equal(anonPut.status, 204);

    // Scores land on the account board, displayed with the account nickname
    await call('POST', '/api/local/leaderboard', {
      json: { name: 'whatever', score: 1234, slot: 2 },
      headers: { Cookie: cookie },
    });
    const board = await call('GET', '/api/local/leaderboard');
    const aliceRow = board.json.top.find((row) => row.name === 'Alice');
    assert.notEqual(aliceRow, undefined);
    assert.equal(aliceRow.score, 1234);
    assert.equal(board.json.top.some((row) => row.name === 'whatever'), false);

    // Progress lands per (uid, slot)
    await call('POST', '/api/local/progress', {
      json: { name: 'whatever', progress: { discovered: { h: 5, o: 10 } } },
      headers: { Cookie: cookie },
    });
    const progressBoard = await call('GET', '/api/local/progress');
    const aliceEntry = progressBoard.json.players.find((p) => p.name === 'Alice');
    assert.notEqual(aliceEntry, undefined);
    assert.equal(aliceEntry.pct, 50);

    // Logout invalidates the cookie
    const out = await call('POST', '/api/local/session/logout', { headers: { Cookie: cookie } });
    assert.equal(out.status, 200);
    const meAfter = await call('GET', '/api/local/session', { headers: { Cookie: cookie } });
    assert.equal(meAfter.json.account, null);

    // Login by email (case-insensitive) + password
    const login = await call('POST', '/api/local/session/login', {
      json: { account: 'ALICE@LOCAL.TEST', password: PASS },
    });
    assert.equal(login.status, 200);
    assert.equal(login.json.deletion_cancelled, false);
    const cookie2 = login.headers.get('set-cookie').split(';')[0];

    // Change password: old password stops working, new one works
    const NEW = 'alice-new-password-456';
    const changed = await call('POST', '/api/local/session/password', {
      json: { old_password: PASS, new_password: NEW },
      headers: { Cookie: cookie2 },
    });
    assert.equal(changed.status, 200);
    const oldLogin = await call('POST', '/api/local/session/login', {
      json: { account: 'alice', password: PASS },
    });
    assert.equal(oldLogin.status, 401);

    // The owner account can never request deletion (the site must always keep an owner)
    const ownerDel = await call('POST', '/api/local/session/delete', { headers: { Cookie: cookie2 } });
    assert.equal(ownerDel.status, 409);
    assert.equal(ownerDel.json.error, 'cannot delete owner');

    // A regular player may request deletion: logout is immediate, login during the grace period cancels
    const bobReg = await call('POST', '/api/local/session/register', {
      json: { username: 'bob', nickname: 'Bob', password: 'bob-password-789' },
    });
    assert.equal(bobReg.status, 201);
    const bobCookie = bobReg.headers.get('set-cookie').split(';')[0];
    const del = await call('POST', '/api/local/session/delete', { headers: { Cookie: bobCookie } });
    assert.equal(del.status, 200);
    assert.equal(del.json.purge_at !== undefined, true);
    const meDeleted = await call('GET', '/api/local/session', { headers: { Cookie: bobCookie } });
    assert.equal(meDeleted.json.account, null);
    const back = await call('POST', '/api/local/session/login', {
      json: { account: 'bob', password: 'bob-password-789' },
    });
    assert.equal(back.status, 200);
    assert.equal(back.json.deletion_cancelled, true);
    const cookie3 = back.headers.get('set-cookie').split(';')[0];
    const meBack = await call('GET', '/api/local/session', { headers: { Cookie: cookie3 } });
    assert.equal(meBack.json.account.purge_at, null);

    // Delete again, log back in to cancel, then cancel explicitly
    const del2 = await call('POST', '/api/local/session/delete', { headers: { Cookie: cookie3 } });
    assert.equal(del2.status, 200);
    const back2 = await call('POST', '/api/local/session/login', {
      json: { account: 'bob', password: 'bob-password-789' },
    });
    assert.equal(back2.json.deletion_cancelled, true);
    const cookie4 = back2.headers.get('set-cookie').split(';')[0];
    const cancel = await call('POST', '/api/local/session/delete/cancel', { headers: { Cookie: cookie4 } });
    assert.equal(cancel.status, 200);
    const meFinal = await call('GET', '/api/local/session', { headers: { Cookie: cookie4 } });
    assert.equal(meFinal.json.account.purge_at, null);

    // Wrong-credential errors are uniform 401s; missing session on protected endpoints is 401
    const bad = await call('POST', '/api/local/session/login', {
      json: { account: 'Ghost', password: NEW },
    });
    assert.equal(bad.status, 401);
    const noSession = await call('POST', '/api/local/session/password', {
      json: { old_password: NEW, new_password: 'another-password' },
    });
    assert.equal(noSession.status, 401);
  });
});
