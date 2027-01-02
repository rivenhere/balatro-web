import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, test } from 'bun:test';

import { createApplication } from '../src/main.js';

const PASS = 'correct horse battery';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'balatro-suspicious-'));
const app = createApplication({
  argv: ['--data-dir', dataDir, '--host', '127.0.0.1', '--port', '0'],
});
const started = await app.server.start();
const base = `http://127.0.0.1:${started.port}`;

afterAll(async () => {
  await app.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

async function call(method, pathname, { json, cookie } = {}) {
  const headers = {};
  if (cookie) headers.Cookie = cookie;
  if (json !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  const response = await fetch(base + pathname, {
    method,
    headers,
    body: json !== undefined ? JSON.stringify(json) : undefined,
  });
  let parsed = null;
  try { parsed = await response.json(); } catch { parsed = null; }
  return { status: response.status, headers: response.headers, json: parsed };
}

// progress snapshot payloads (the game reports these after the lb-sync bridge command)
const fullProgress = {
  name: 'Suspicious Sam',
  progress: {
    discovered: { h: 323, o: 323 },
    challenges: { h: 0, o: 0 },
    joker_stickers: { h: 0, o: 0 },
    deck_stakes: { h: 0, o: 0 },
  },
};
const partialProgress = {
  name: 'Suspicious Sam',
  progress: {
    discovered: { h: 12, o: 323 },
    challenges: { h: 0, o: 0 },
    joker_stickers: { h: 0, o: 0 },
    deck_stakes: { h: 0, o: 0 },
  },
};

async function adminProgressRows(cookie) {
  const res = await call('GET', '/api/local/admin/scores', { cookie });
  assert.equal(res.status, 200);
  return res.json.progress || [];
}

describe('suspicious progress flag (voluntary fun board consistency check)', () => {
  let cookie;

  test('setup: first registered account (becomes admin)', async () => {
    const reg = await call('POST', '/api/local/session/register', {
      json: { username: 'sams', nickname: 'Sams', password: PASS },
    });
    assert.equal(reg.status, 201);
    cookie = (reg.headers.get('set-cookie') || '').split(';')[0];
    assert.ok(cookie);
  });

  test('full discovery with no play record is flagged suspicious', async () => {
    const sub = await call('POST', '/api/local/progress', { json: { ...fullProgress, slot: 1 }, cookie });
    assert.equal(sub.status, 200);
    const rows = await adminProgressRows(cookie);
    const row = rows.find((r) => r.uid && r.slot === 1);
    assert.ok(row, 'progress row exists');
    assert.equal(row.suspicious, true);
  });

  test('after real runs the flag clears on the next sync', async () => {
    const run = await call('POST', '/api/local/leaderboard', {
      json: { name: 'Suspicious Sam', score: 1200, ante: 3, dollars: 4, rounds: 12, deck: 'Red Deck', win: 0, slot: 1 },
      cookie,
    });
    assert.equal(run.status, 200);
    assert.equal(run.json.ok, true);
    const sub = await call('POST', '/api/local/progress', { json: { ...fullProgress, slot: 1 }, cookie });
    assert.equal(sub.status, 200);
    const rows = await adminProgressRows(cookie);
    const row = rows.find((r) => r.slot === 1);
    assert.equal(row.suspicious, false);
  });

  test('partial discovery is never flagged', async () => {
    const sub = await call('POST', '/api/local/progress', { json: { ...partialProgress, slot: 2 }, cookie });
    assert.equal(sub.status, 200);
    const rows = await adminProgressRows(cookie);
    const row = rows.find((r) => r.slot === 2);
    assert.equal(row.suspicious, false);
  });

  test('all_unlocked submissions are still skipped entirely', async () => {
    const sub = await call('POST', '/api/local/progress', {
      json: { ...fullProgress, all_unlocked: true, slot: 3 },
      cookie,
    });
    assert.equal(sub.status, 200);
    assert.deepEqual(sub.json, { ok: true, skipped: true });
    const rows = await adminProgressRows(cookie);
    assert.equal(rows.find((r) => r.slot === 3), undefined);
  });

  test('suspicious rows stay on the public progress board (admins decide)', async () => {
    // fresh account, no runs: full discovery → flagged; the board still lists the snapshot
    const reg = await call('POST', '/api/local/session/register', {
      json: { username: 'boardy', nickname: 'Boardy', password: PASS },
    });
    assert.equal(reg.status, 201);
    const cookie2 = (reg.headers.get('set-cookie') || '').split(';')[0];
    const sub = await call('POST', '/api/local/progress', { json: { ...fullProgress, name: 'Boardy', slot: 1 }, cookie: cookie2 });
    assert.equal(sub.status, 200);
    const rows = (await adminProgressRows(cookie)).filter((r) => r.nickname === 'Boardy');
    assert.equal(rows.length, 1);
    assert.equal(rows[0].suspicious, true);
    const board = await call('GET', '/api/local/progress');
    assert.equal(board.status, 200);
    const entry = board.json.players.find((p) => p.name === 'Boardy');
    assert.ok(entry, 'flagged snapshot still appears on the board');
  });
});
