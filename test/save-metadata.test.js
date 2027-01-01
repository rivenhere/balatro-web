import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, test } from 'bun:test';
import { Database } from 'bun:sqlite';

import { createApplication } from '../src/main.js';
import { SqliteDatabase } from '../src/adapters/persistence/sqlite/sqlite-database.js';
import { EMPTY_SAVE, revisionOf } from '../src/domain/entities/save-snapshot.js';

const PASS = 'correct horse battery';

describe('legacy database migration: user_saves.device_id', () => {
  test('adds the device_id column to older saves tables and keeps data intact', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'balatro-save-meta-migrate-'));
    const file = path.join(dir, 'balatro.db');
    try {
      const raw = new Database(file);
      raw.exec(`
        CREATE TABLE user_saves (
          uid TEXT NOT NULL,
          slot INTEGER NOT NULL CHECK (slot BETWEEN 0 AND 3),
          etag TEXT NOT NULL,
          payload BLOB NOT NULL,
          updated_at TEXT NOT NULL,
          PRIMARY KEY (uid, slot)
        );
        INSERT INTO user_saves VALUES ('u1', 1, '"x"', X'7B7D', '2026-01-01');
      `);
      raw.close();

      const db = new SqliteDatabase(file);
      try {
        const cols = db.prepare('PRAGMA table_info(user_saves)').all().map((col) => col.name);
        assert.equal(cols.includes('device_id'), true);
        // existing rows survive the migration and still read back
        const row = db.prepare('SELECT uid, slot, etag FROM user_saves').get();
        assert.equal(row.uid, 'u1');
        assert.ok(row.device_id === null || row.device_id === undefined);
      } finally {
        db.close();
      }

      // reopening is idempotent
      const again = new SqliteDatabase(file);
      try {
        const cols = again.prepare('PRAGMA table_info(user_saves)').all().map((col) => col.name);
        assert.equal(cols.includes('device_id'), true);
      } finally {
        again.close();
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'balatro-save-meta-http-'));
const app = createApplication({
  argv: ['--data-dir', dataDir, '--host', '127.0.0.1', '--port', '0'],
});
const started = await app.server.start();
const base = `http://127.0.0.1:${started.port}`;

afterAll(async () => {
  await app.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

async function call(method, pathname, { json, body, headers = {}, cookie } = {}) {
  const init = { method, headers: { ...headers } };
  if (cookie) init.headers.Cookie = cookie;
  if (json !== undefined) {
    init.body = JSON.stringify(json);
    if (init.headers['Content-Type'] === undefined) init.headers['Content-Type'] = 'application/json';
  }
  if (body !== undefined) init.body = body;
  const response = await fetch(base + pathname, init);
  const raw = Buffer.from(await response.arrayBuffer());
  let parsed = null;
  try { parsed = JSON.parse(raw.toString('utf8')); } catch { parsed = null; }
  return { status: response.status, headers: response.headers, json: parsed };
}

const encodeSave = (files) => Buffer.from(JSON.stringify({ version: 1, files }), 'utf8');
const b64 = (text) => Buffer.from(text, 'utf8').toString('base64');
const etagOf = (payload) => revisionOf(payload);

describe('HTTP: save slot device metadata', () => {
  let cookie;

  test('setup: register an account', async () => {
    const reg = await call('POST', '/api/local/session/register', {
      json: { username: 'saver', nickname: 'Saver', password: PASS },
    });
    assert.equal(reg.status, 201);
    cookie = (reg.headers.get('set-cookie') || '').split(';')[0];
    assert.ok(cookie);
  });

  test('PUT with X-Device-Id records it; GET reports updated_at and device_id per slot', async () => {
    const empty = Buffer.from(EMPTY_SAVE);
    const payload = encodeSave({ 'profile.jkr': b64('meta-profile') });
    const put = await call('PUT', '/api/local/save/1', {
      body: payload,
      headers: {
        'Content-Type': 'application/json',
        'If-Match': etagOf(empty),
        'X-Device-Id': 'dev-phone-a',
      },
      cookie,
    });
    assert.equal(put.status, 204);

    const read = await call('GET', '/api/local/save', { cookie });
    assert.equal(read.status, 200);
    const slot1 = read.json.slots['1'];
    assert.equal(slot1.device_id, 'dev-phone-a');
    assert.equal(typeof slot1.updated_at, 'string');
    assert.ok(slot1.updated_at.length > 0);
    // untouched slots have no metadata
    assert.equal(read.json.slots['2'].device_id, undefined);
    assert.equal(read.json.slots['2'].updated_at, undefined);
    assert.equal(read.json.slots['2'].etag, etagOf(empty));
  });

  test('PUT without the header clears device_id; over-long ids are truncated; anonymous slots expose no metadata', async () => {
    const read1 = await call('GET', '/api/local/save', { cookie });
    const etag = read1.json.slots['1'].etag;
    const payload = encodeSave({ 'profile.jkr': b64('meta-profile-2') });

    const trunc = await call('PUT', '/api/local/save/1', {
      body: payload,
      headers: {
        'Content-Type': 'application/json',
        'If-Match': etag,
        'X-Device-Id': 'd'.repeat(100),
      },
      cookie,
    });
    assert.equal(trunc.status, 204);
    let read = await call('GET', '/api/local/save', { cookie });
    assert.equal(read.json.slots['1'].device_id, 'd'.repeat(64));

    const cleared = await call('PUT', '/api/local/save/1', {
      body: encodeSave({ 'profile.jkr': b64('meta-profile-3') }),
      headers: { 'Content-Type': 'application/json', 'If-Match': read.json.slots['1'].etag },
      cookie,
    });
    assert.equal(cleared.status, 204);
    read = await call('GET', '/api/local/save', { cookie });
    assert.equal(read.json.slots['1'].device_id, undefined);
    assert.equal(typeof read.json.slots['1'].updated_at, 'string');

    // anonymous request reads the shared machine slots: shape unchanged, no metadata keys
    const anon = await call('GET', '/api/local/save');
    assert.equal(anon.status, 200);
    assert.equal(anon.json.slots['0'].etag, etagOf(Buffer.from(EMPTY_SAVE)));
    assert.equal('device_id' in anon.json.slots['0'], false);
  });
});
