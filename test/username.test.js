import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, test } from 'bun:test';
import { Database } from 'bun:sqlite';

import { createApplication } from '../src/main.js';
import { SqliteDatabase } from '../src/adapters/persistence/sqlite/sqlite-database.js';
import { SqliteUserRepository } from '../src/adapters/persistence/sqlite/sqlite-user-repository.js';
import { ValidationError } from '../src/domain/errors.js';
import { isValidUsername, requireUsername } from '../src/domain/username.js';

const PASS = 'correct horse battery';

describe('username rules', () => {
  test('3-20 chars, starts with a letter, letters/digits/underscore only; trimmed', () => {
    assert.equal(requireUsername('  alice_01  '), 'alice_01');
    assert.equal(requireUsername('A1_'), 'A1_');
    assert.equal(requireUsername('a'.repeat(20)), 'a'.repeat(20));
    for (const bad of [undefined, null, '', 'ab', '1bob', '_bob', 'bob!', 'b o b', 'a'.repeat(21), '中文名', 123]) {
      assert.throws(() => requireUsername(bad), (e) => e instanceof ValidationError && e.code === 'invalid username');
      assert.equal(isValidUsername(bad), false);
    }
  });
});

describe('legacy database migration: username backfill', () => {
  test('adds username, reuses valid nicknames, derives handles for the rest, and stays idempotent', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'balatro-username-migrate-'));
    const file = path.join(dir, 'balatro.db');
    try {
      const raw = new Database(file);
      raw.exec(`
        CREATE TABLE users (
          uid TEXT PRIMARY KEY, nickname TEXT NOT NULL UNIQUE, email TEXT, is_admin INTEGER NOT NULL DEFAULT 0,
          pass_salt TEXT NOT NULL, pass_hash TEXT NOT NULL, purge_at TEXT, last_rename_at TEXT, online_cid TEXT,
          locked_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
        );
        INSERT INTO users VALUES ('u-admin', 'admin', NULL, 1, 's', 'h', NULL, NULL, NULL, NULL, '2026-01-01', '2026-01-01');
        INSERT INTO users VALUES ('0f8a6c2e-1111-2222-3333-444455556666', '小明', NULL, 0, 's', 'h', NULL, NULL, NULL, NULL, '2026-01-02', '2026-01-02');
        INSERT INTO users VALUES ('u-bob', 'Bob_99', NULL, 0, 's', 'h', NULL, NULL, NULL, NULL, '2026-01-03', '2026-01-03');
      `);
      raw.close();

      const db = new SqliteDatabase(file);
      try {
        const users = new SqliteUserRepository({ db });
        // valid nicknames become usernames as-is; nicknames that are not valid handles get a uid-derived one
        assert.equal(users.findByUid('u-admin').username, 'admin');
        assert.equal(users.findByUid('u-bob').username, 'Bob_99');
        const derived = users.findByUid('0f8a6c2e-1111-2222-3333-444455556666').username;
        assert.match(derived, /^user_[0-9a-f]+$/);
        assert.equal(isValidUsername(derived), true);
        // lookup is case-insensitive
        assert.equal(users.findByUsername('ADMIN').uid, 'u-admin');
        // roles migrated alongside: the single old admin is now the owner
        assert.equal(users.findByUid('u-admin').role, 'owner');
      } finally {
        db.close();
      }

      // reopening keeps the backfilled handles unchanged
      const again = new SqliteDatabase(file);
      try {
        const users = new SqliteUserRepository({ db: again });
        assert.equal(users.findByUid('u-admin').username, 'admin');
        assert.match(users.findByUid('0f8a6c2e-1111-2222-3333-444455556666').username, /^user_[0-9a-f]+$/);
      } finally {
        again.close();
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'balatro-username-http-'));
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
  const init = { method, headers };
  if (json !== undefined) {
    init.body = JSON.stringify(json);
    headers['Content-Type'] = 'application/json';
  }
  const response = await fetch(base + pathname, init);
  let body = null;
  try { body = await response.json(); } catch { body = null; }
  return { status: response.status, headers: response.headers, json: body };
}

function cookieOf(res) {
  return (res.headers.get('set-cookie') || '').split(';')[0];
}

describe('HTTP: username + nickname accounts', () => {
  test('register requires a unique username; login uses username or email; rename keeps the username', async () => {
    // missing / malformed username is rejected before anything is created
    const missing = await call('POST', '/api/local/session/register', { json: { nickname: 'NoUser', password: PASS } });
    assert.equal(missing.status, 400);
    assert.equal(missing.json.error, 'invalid username');
    const malformed = await call('POST', '/api/local/session/register', { json: { username: '9x', nickname: 'NoUser', password: PASS } });
    assert.equal(malformed.status, 400);
    assert.equal(malformed.json.error, 'invalid username');

    const owner = await call('POST', '/api/local/session/register', {
      json: { username: 'boss', nickname: 'Boss', email: 'boss@example.com', password: PASS },
    });
    assert.equal(owner.status, 201);
    assert.equal(owner.json.account.username, 'boss');
    assert.equal(owner.json.account.nickname, 'Boss');
    const ownerCookie = cookieOf(owner);

    // username and nickname are each unique (case-insensitively)
    const dupUser = await call('POST', '/api/local/session/register', { json: { username: 'BOSS', nickname: 'Other', password: PASS } });
    assert.equal(dupUser.status, 409);
    assert.equal(dupUser.json.error, 'username taken');
    const dupNick = await call('POST', '/api/local/session/register', { json: { username: 'other', nickname: 'boss', password: PASS } });
    assert.equal(dupNick.status, 409);
    assert.equal(dupNick.json.error, 'nickname taken');

    const alice = await call('POST', '/api/local/session/register', { json: { username: 'alice_01', nickname: 'PhantomPanda358', password: PASS } });
    assert.equal(alice.status, 201);
    const aliceCookie = cookieOf(alice);
    assert.equal(alice.json.account.username, 'alice_01');
    assert.equal(alice.json.account.nickname, 'PhantomPanda358');

    // session status carries the username too
    const status = await call('GET', '/api/local/status', { cookie: aliceCookie });
    assert.equal(status.json.account.username, 'alice_01');

    // login: username (case-insensitive) or email works; the nickname does not
    assert.equal((await call('POST', '/api/local/session/login', { json: { account: 'ALICE_01', password: PASS } })).status, 200);
    assert.equal((await call('POST', '/api/local/session/login', { json: { account: 'boss@example.com', password: PASS } })).status, 200);
    const byNick = await call('POST', '/api/local/session/login', { json: { account: 'PhantomPanda358', password: PASS } });
    assert.equal(byNick.status, 401);
    assert.equal(byNick.json.error, 'invalid credentials');

    // the player may change the nickname (display name) but not the username
    const renamed = await call('POST', '/api/local/session/nickname', { cookie: aliceCookie, json: { nickname: 'NeonTiger123' } });
    assert.equal(renamed.status, 200);
    assert.equal(renamed.json.account.nickname, 'NeonTiger123');
    assert.equal(renamed.json.account.username, 'alice_01');
    // ...and the old nickname no longer matches, while the username still logs in
    assert.equal((await call('POST', '/api/local/session/login', { json: { account: 'NeonTiger123', password: PASS } })).status, 401);
    assert.equal((await call('POST', '/api/local/session/login', { json: { account: 'alice_01', password: PASS } })).status, 200);

    // only an admin can change a username: a player's own admin call is forbidden
    const aliceUid = alice.json.account.uid;
    const selfEdit = await call('POST', '/api/local/admin/accounts/update', { cookie: aliceCookie, json: { uid: aliceUid, username: 'stolen' } });
    assert.equal(selfEdit.status, 403);

    // the owner changes it from the panel; login moves to the new username
    const edited = await call('POST', '/api/local/admin/accounts/update', { cookie: ownerCookie, json: { uid: aliceUid, username: 'alice_new' } });
    assert.equal(edited.status, 200);
    const listed = await call('GET', '/api/local/admin/accounts', { cookie: ownerCookie });
    const row = listed.json.accounts.find((a) => a.uid === aliceUid);
    assert.equal(row.username, 'alice_new');
    assert.equal(row.nickname, 'NeonTiger123');
    assert.equal((await call('POST', '/api/local/session/login', { json: { account: 'alice_01', password: PASS } })).status, 401);
    assert.equal((await call('POST', '/api/local/session/login', { json: { account: 'alice_new', password: PASS } })).status, 200);
  });
});
