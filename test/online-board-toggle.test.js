import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeEach, describe, test } from 'bun:test';
import { Database } from 'bun:sqlite';

import { createApplication } from '../src/main.js';
import { SqliteDatabase } from '../src/adapters/persistence/sqlite/sqlite-database.js';
import { DomainError } from '../src/domain/errors.js';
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
  InMemorySettingsRepository,
  InMemoryUserRepository,
} from './helpers/fakes.js';

const NOW = '2027-01-01T10:00:00Z';
const PASS = 'correct horse battery';

describe('public online board: fixed address and on/off switch', () => {
  test('http client always talks to the official site; the switch turns every request off', async () => {
    assert.equal(ONLINE_API_BASE, 'https://balatro.025060.xyz');
    const settings = new InMemorySettingsRepository();
    const requested = [];
    const fetchImpl = async (url) => {
      requested.push(url);
      return { status: 200, json: async () => ({ ok: true, top: [] }) };
    };
    const board = createHttpOnlineBoard({ settings, fetchImpl });
    assert.equal(board.isEnabled(), true);
    const res = await board.listLeaderboard({ n: 5 });
    assert.equal(res.status, 200);
    assert.equal(requested[0], `${ONLINE_API_BASE}/api/leaderboard?n=5`);

    // switched off: the board reports itself disabled, requests fail before touching the network
    settings.set('online_board_enabled', '0');
    assert.equal(board.isEnabled(), false);
    await assert.rejects(() => board.rename({ cid: 'bal-0001', name: 'Alice' }), /not configured/);
    await assert.rejects(() => board.leave({ cid: 'bal-0001', deleteScores: true }), /not configured/);
    assert.equal(requested.length, 1);

    // switched back on: the same fixed address is used again
    settings.set('online_board_enabled', '1');
    assert.equal(board.isEnabled(), true);
    await board.listLeaderboard({});
    assert.equal(requested[1], `${ONLINE_API_BASE}/api/leaderboard`);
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

  test('legacy databases drop the old editable online_api_base row on startup', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'balatro-online-migrate-'));
    const file = path.join(dir, 'balatro.db');
    try {
      const raw = new Database(file);
      raw.exec(`
        CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT);
        INSERT INTO settings VALUES ('online_api_base', 'https://custom.example', '2026-01-01');
        INSERT INTO settings VALUES ('reg_mode', 'invite', '2026-01-01');
      `);
      raw.close();

      const db = new SqliteDatabase(file);
      try {
        const legacy = db.prepare("SELECT value FROM settings WHERE key = 'online_api_base'").get();
        assert.equal(legacy, null);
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

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'balatro-online-toggle-http-'));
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

describe('HTTP: public online board switch', () => {
  test('status exposes the switch, the owner can toggle it, the address cannot be set', async () => {
    const before = await call('GET', '/api/local/status');
    assert.equal(before.json.online_board_enabled, true);

    const reg = await call('POST', '/api/local/session/register', {
      json: { username: 'owner', nickname: 'Owner', password: PASS },
    });
    assert.equal(reg.status, 201);
    const cookie = cookieOf(reg);

    // switch the public online board off
    const off = await call('PUT', '/api/local/admin/settings', { cookie, json: { online_board_enabled: false } });
    assert.equal(off.status, 200);
    assert.equal(off.json.settings.online_board_enabled, false);
    assert.equal('online_api_base' in off.json.settings, false);
    assert.equal((await call('GET', '/api/local/status')).json.online_board_enabled, false);

    // the old editable URL is rejected outright — no custom online address can be configured
    const custom = await call('PUT', '/api/local/admin/settings', {
      cookie, json: { online_api_base: 'https://evil.example' },
    });
    assert.equal(custom.status, 400);
    assert.equal(custom.json.error, 'invalid setting');

    // with the board off the local proxy answers "unavailable" without contacting any external host
    const proxy = await call('GET', '/api/local/online/leaderboard', { cookie });
    assert.equal(proxy.status, 503);
    assert.equal(proxy.json.error, 'online unavailable');

    // switched back on
    const on = await call('PUT', '/api/local/admin/settings', { cookie, json: { online_board_enabled: true } });
    assert.equal(on.status, 200);
    assert.equal(on.json.settings.online_board_enabled, true);
    assert.equal((await call('GET', '/api/local/status')).json.online_board_enabled, true);
  });
});
