import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeEach, describe, test } from 'bun:test';
import { Database } from 'bun:sqlite';

import { createApplication } from '../src/main.js';
import { SqliteDatabase } from '../src/adapters/persistence/sqlite/sqlite-database.js';
import { DomainError } from '../src/domain/errors.js';
import { loadConfig, parseArgs } from '../src/infrastructure/config.js';
import { ONLINE_API_BASE, createHttpOnlineBoard } from '../src/infrastructure/http/online-board-client.js';
import { register } from '../src/application/use-cases/register.js';
import { renameAccount } from '../src/application/use-cases/rename-account.js';
import { adminPurgeAccount } from '../src/application/use-cases/admin-purge-account.js';
import { purgeExpiredAccounts } from '../src/application/use-cases/purge-expired-accounts.js';
import {
  InMemoryIdentity,
  InMemoryInviteRepository,
  InMemoryOnlineBoard,
  InMemorySessionRepository,
  InMemoryUserRepository,
} from './helpers/fakes.js';

const NOW = '2027-01-01T10:00:00Z';
const PASS = 'correct horse battery';

describe('public online board: fixed address and --no-online-board startup flag', () => {
  test('defaults to enabled; --no-online-board switches it off and is the only online-board option', () => {
    assert.equal(loadConfig([]).onlineBoardEnabled, true);
    assert.equal(loadConfig(['--no-online-board']).onlineBoardEnabled, false);
    assert.equal(loadConfig(['--no-online-board', '--port', '0']).port, 0);
    // no value is taken for the boolean flag; unknown spellings are rejected
    assert.equal(parseArgs(['--no-online-board']).onlineBoard, false);
    assert.throws(() => parseArgs(['--no-online-board=true']), /unknown option/);
    assert.throws(() => parseArgs(['--online-board', 'off']), /unknown option/);
  });

  test('http client always talks to the official site; the startup flag turns every request off', async () => {
    assert.equal(ONLINE_API_BASE, 'https://balatro.025060.xyz');
    const requested = [];
    const fetchImpl = async (url) => {
      requested.push(url);
      return { status: 200, json: async () => ({ ok: true, top: [] }) };
    };

    const on = createHttpOnlineBoard({ fetchImpl });
    assert.equal(on.isEnabled(), true);
    const res = await on.listLeaderboard({ n: 5 });
    assert.equal(res.status, 200);
    assert.equal(requested[0], `${ONLINE_API_BASE}/api/leaderboard?n=5`);

    const off = createHttpOnlineBoard({ enabled: false, fetchImpl });
    assert.equal(off.isEnabled(), false);
    await assert.rejects(() => off.rename({ cid: 'bal-0001', name: 'Alice' }), /not configured/);
    await assert.rejects(() => off.leave({ cid: 'bal-0001', deleteScores: true }), /not configured/);
    await assert.rejects(() => off.listLeaderboard({}), /not configured/);
    assert.equal(requested.length, 1);
  });

  describe('account use cases skip online forwarding while the board is off', () => {
    let users;
    let sessions;
    let invites;
    let identity;
    let online;
    let alice;

    beforeEach(async () => {
      users = new InMemoryUserRepository();
      sessions = new InMemorySessionRepository();
      invites = new InMemoryInviteRepository();
      identity = new InMemoryIdentity();
      online = new InMemoryOnlineBoard();
      alice = await register({ input: { username: 'alice', nickname: 'Alice', password: PASS }, now: NOW, users, sessions, invites, identity, regMode: 'open' });
      await register({ input: { username: 'bob', nickname: 'Bob', password: PASS }, now: NOW, users, sessions, invites, identity, regMode: 'open' });
    });

    test('rename, purge and grace-period sweep leave the online board alone when it is switched off', async () => {
      const owner = users.findByUid(alice.account.uid);
      const bob = users.findByNickname('Bob');
      users.setOnlineCid({ uid: alice.account.uid, onlineCid: 'bal-aaaa-0001', updatedAt: NOW });
      users.setOnlineCid({ uid: bob.uid, onlineCid: 'bal-bbbb-0002', updatedAt: NOW });
      online.enabled = false;

      // rename goes through locally instead of failing with "online unavailable"
      const renamed = await renameAccount({
        uid: alice.account.uid, input: { nickname: 'Alicia' }, now: NOW, users, online, cooldownDays: 7,
      });
      assert.deepEqual(renamed, { ok: true, nickname: 'Alicia' });
      assert.equal(users.findByUid(alice.account.uid).nickname, 'Alicia');
      assert.equal(online.calls.length, 0);

      // admin purge deletes locally without asking the online board to leave
      await adminPurgeAccount({ uid: bob.uid, actor: owner, users, online });
      assert.equal(users.findByUid(bob.uid), null);
      assert.equal(online.calls.length, 0);

      // the same is true for expired grace periods
      users.setPurgeAt({ uid: alice.account.uid, purgeAt: NOW, updatedAt: NOW });
      const swept = await purgeExpiredAccounts({ now: NOW, users, online });
      assert.equal(swept.purged, 1);
      assert.equal(users.findByUid(alice.account.uid), null);
      assert.equal(online.calls.length, 0);
    });

    test('with the board on the online calls still happen and failures still block', async () => {
      const owner = users.findByUid(alice.account.uid);
      const bob = users.findByNickname('Bob');
      users.setOnlineCid({ uid: alice.account.uid, onlineCid: 'bal-aaaa-0001', updatedAt: NOW });
      users.setOnlineCid({ uid: bob.uid, onlineCid: 'bal-bbbb-0002', updatedAt: NOW });
      online.fail = true;
      await assert.rejects(
        () => renameAccount({ uid: alice.account.uid, input: { nickname: 'Alicia' }, now: NOW, users, online, cooldownDays: 7 }),
        (e) => e instanceof DomainError && e.code === 'online unavailable',
      );
      assert.equal(online.calls[0].method, 'rename');
      await assert.rejects(
        () => adminPurgeAccount({ uid: bob.uid, actor: owner, users, online }),
        (e) => e instanceof DomainError && e.code === 'online unavailable',
      );
      assert.equal(users.findByUid(bob.uid).onlineCid, 'bal-bbbb-0002');
    });
  });

  test('legacy databases drop obsolete online-board rows on startup', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'balatro-online-migrate-'));
    const file = path.join(dir, 'balatro.db');
    try {
      const raw = new Database(file);
      raw.exec(`
        CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT);
        INSERT INTO settings VALUES ('online_api_base', 'https://custom.example', '2026-01-01');
        INSERT INTO settings VALUES ('online_board_enabled', '0', '2026-01-01');
        INSERT INTO settings VALUES ('reg_mode', 'invite', '2026-01-01');
      `);
      raw.close();

      const db = new SqliteDatabase(file);
      try {
        const legacy = db.prepare("SELECT key FROM settings WHERE key IN ('online_api_base', 'online_board_enabled')").all();
        assert.deepEqual(legacy, []);
        const kept = db.prepare("SELECT value FROM settings WHERE key = 'reg_mode'").get();
        assert.equal(kept.value, 'invite');
      } finally {
        db.close();
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

const dirs = [];
function startApp(extraArgv = []) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'balatro-online-flag-http-'));
  dirs.push(dataDir);
  return createApplication({
    argv: ['--data-dir', dataDir, '--host', '127.0.0.1', '--port', '0', ...extraArgv],
  });
}

const defaultApp = startApp();
const defaultStarted = await defaultApp.server.start();
const defaultBase = `http://127.0.0.1:${defaultStarted.port}`;

const offApp = startApp(['--no-online-board']);
const offStarted = await offApp.server.start();
const offBase = `http://127.0.0.1:${offStarted.port}`;

afterAll(async () => {
  await defaultApp.close();
  await offApp.close();
  for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
});

async function call(base, method, pathname, { json, cookie } = {}) {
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

describe('HTTP: public online board switch is a startup flag, not a setting', () => {
  test('default server reports the board on and rejects both old settings keys', async () => {
    const before = await call(defaultBase, 'GET', '/api/local/status');
    assert.equal(before.json.online_board_enabled, true);

    const reg = await call(defaultBase, 'POST', '/api/local/session/register', {
      json: { username: 'owner', nickname: 'Owner', password: PASS },
    });
    assert.equal(reg.status, 201);
    const cookie = cookieOf(reg);

    const settings = await call(defaultBase, 'GET', '/api/local/admin/settings', { cookie });
    assert.equal(settings.status, 200);
    assert.equal('online_board_enabled' in settings.json.settings, false);
    assert.equal('online_api_base' in settings.json.settings, false);

    // no custom online address can be configured
    const custom = await call(defaultBase, 'PUT', '/api/local/admin/settings', {
      cookie, json: { online_api_base: 'https://evil.example' },
    });
    assert.equal(custom.status, 400);
    assert.equal(custom.json.error, 'invalid setting');

    // the on/off switch cannot be flipped from the admin panel either
    const toggle = await call(defaultBase, 'PUT', '/api/local/admin/settings', {
      cookie, json: { online_board_enabled: false },
    });
    assert.equal(toggle.status, 400);
    assert.equal(toggle.json.error, 'invalid setting');
    assert.equal((await call(defaultBase, 'GET', '/api/local/status')).json.online_board_enabled, true);
  });

  test('server started with --no-online-board reports it off and keeps everything local', async () => {
    const status = await call(offBase, 'GET', '/api/local/status');
    assert.equal(status.status, 200);
    assert.equal(status.json.online_board_enabled, false);

    const reg = await call(offBase, 'POST', '/api/local/session/register', {
      json: { username: 'owner', nickname: 'Owner', password: PASS },
    });
    assert.equal(reg.status, 201);
    const cookie = cookieOf(reg);

    // the local proxy refuses to contact the online board
    const proxy = await call(offBase, 'GET', '/api/local/online/leaderboard', { cookie });
    assert.equal(proxy.status, 503);
    assert.equal(proxy.json.error, 'online unavailable');

    // renaming stays purely local and still works
    const renamed = await call(offBase, 'POST', '/api/local/session/nickname', { cookie, json: { nickname: 'OwnerTwo' } });
    assert.equal(renamed.status, 200);
    assert.equal(renamed.json.account.nickname, 'OwnerTwo');
    assert.equal((await call(offBase, 'GET', '/api/local/status')).json.online_board_enabled, false);
  });
});
