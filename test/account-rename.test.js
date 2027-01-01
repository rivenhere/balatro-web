import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeEach, describe, test } from 'bun:test';

import { createApplication } from '../src/main.js';
import { ConflictError, DomainError, UnauthorizedError, ValidationError } from '../src/domain/errors.js';
import { register } from '../src/application/use-cases/register.js';
import { renameAccount } from '../src/application/use-cases/rename-account.js';
import { bindOnlineCid, ensureOnlineCid } from '../src/application/use-cases/online-identity.js';
import { purgeExpiredAccounts } from '../src/application/use-cases/purge-expired-accounts.js';
import { adminPurgeAccount } from '../src/application/use-cases/admin-purge-account.js';
import { requestAccountDeletion } from '../src/application/use-cases/request-account-deletion.js';
import {
  InMemoryIdentity,
  InMemoryInviteRepository,
  InMemoryOnlineBoard,
  InMemorySessionRepository,
  InMemoryUserRepository,
} from './helpers/fakes.js';

const NOW = '2027-01-01T10:00:00Z';
const PASS = 'correct horse battery';
const DAY = 86400000;

describe('account rename use cases (in-memory fakes)', () => {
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

  const rename = (input, overrides = {}) => renameAccount({
    uid: alice.account.uid, input, now: NOW, users, online, cooldownDays: 7, ...overrides,
  });

  test('renames the account, stamps the cooldown and blocks a second rename until it expires', async () => {
    const res = await rename({ nickname: 'Alicia' });
    assert.deepEqual(res, { ok: true, nickname: 'Alicia' });
    assert.equal(users.findByUid(alice.account.uid).nickname, 'Alicia');
    assert.equal(users.findByUid(alice.account.uid).lastRenameAt, NOW);

    await assert.rejects(
      () => rename({ nickname: 'Alice2' }),
      (error) => error instanceof ConflictError && error.code === 'rename cooldown' && error.details.remain_days === 7,
    );
    // after the cooldown the next rename is allowed
    const later = new Date(Date.parse(NOW) + 8 * DAY).toISOString();
    const second = await rename({ nickname: 'Alice2' }, { now: later });
    assert.equal(second.nickname, 'Alice2');
    assert.equal(users.findByUid(alice.account.uid).nickname, 'Alice2');
  });

  test('cooldown is admin-configurable (0 disables it) and the same name is a no-op', async () => {
    const same = await rename({ nickname: 'Alice' });
    assert.deepEqual(same, { ok: true, nickname: 'Alice' });
    assert.equal(users.findByUid(alice.account.uid).lastRenameAt ?? null, null);

    await rename({ nickname: 'Alicia' });
    await assert.rejects(
      () => rename({ nickname: 'Alice3' }),
      (error) => error instanceof ConflictError && error.code === 'rename cooldown',
    );
    // admin turns the cooldown off → immediate rename works
    const res = await rename({ nickname: 'Alice3' }, { cooldownDays: 0 });
    assert.equal(res.nickname, 'Alice3');
  });

  test('rejects taken or invalid names', async () => {
    await assert.rejects(() => rename({ nickname: 'bob' }), (e) => e instanceof ConflictError && e.code === 'nickname taken');
    await assert.rejects(() => rename({ nickname: '<bad>' }), ValidationError);
    await assert.rejects(() => rename({ nickname: 'x'.repeat(21) }), ValidationError);
    await assert.rejects(
      () => renameAccount({ uid: 'ghost', input: { nickname: 'Zed' }, now: NOW, users, online }),
      UnauthorizedError,
    );
  });

  test('linked accounts forward the rename to the online board with the bound cloud ID', async () => {
    users.setOnlineCid({ uid: alice.account.uid, onlineCid: 'bal-aaaa-bbbb-cccc', updatedAt: NOW });
    await rename({ nickname: 'Alicia' });
    assert.deepEqual(online.calls, [{ method: 'rename', params: { cid: 'bal-aaaa-bbbb-cccc', name: 'Alicia' } }]);
  });

  test('online cooldown / name taken / outage block the local rename; unlinked accounts stay local', async () => {
    // unlinked: no online call at all
    await rename({ nickname: 'LocalOnly' });
    assert.equal(online.calls.length, 0);

    const other = await register({ input: { username: 'carol', nickname: 'Carol', password: PASS }, now: NOW, users, sessions, invites, identity, regMode: 'open' });
    users.setOnlineCid({ uid: other.account.uid, onlineCid: 'bal-cccc-dddd-eeee', updatedAt: NOW });

    online.renameReply = { status: 200, data: { ok: false, error: 'rename cooldown', remainMs: 3 * DAY } };
    await assert.rejects(
      () => rename({ nickname: 'Carol2' }, { uid: other.account.uid }),
      (e) => e instanceof ConflictError && e.code === 'rename cooldown' && e.details.remain_days === 3,
    );
    assert.equal(users.findByUid(other.account.uid).nickname, 'Carol');

    online.renameReply = { status: 200, data: { ok: false, error: 'name taken' } };
    await assert.rejects(
      () => rename({ nickname: 'TakenOnline' }, { uid: other.account.uid }),
      (e) => e instanceof ConflictError && e.code === 'online name taken',
    );
    assert.equal(users.findByUid(other.account.uid).nickname, 'Carol');

    online.fail = true;
    await assert.rejects(
      () => rename({ nickname: 'Offline' }, { uid: other.account.uid }),
      (e) => e instanceof DomainError && e.code === 'online unavailable' && e.status === 503,
    );
    assert.equal(users.findByUid(other.account.uid).nickname, 'Carol');
  });
});

describe('online cloud ID binding (in-memory fakes)', () => {
  let users;
  let sessions;
  let invites;
  let identity;
  let alice;
  let bob;

  beforeEach(async () => {
    users = new InMemoryUserRepository();
    sessions = new InMemorySessionRepository();
    invites = new InMemoryInviteRepository();
    identity = new InMemoryIdentity();
    alice = await register({ input: { username: 'alice', nickname: 'Alice', password: PASS }, now: NOW, users, sessions, invites, identity, regMode: 'open' });
    bob = await register({ input: { username: 'bob', nickname: 'Bob', password: PASS }, now: NOW, users, sessions, invites, identity, regMode: 'open' });
  });

  test('adopts a free browser cloud ID, never steals one bound to another account, and generates one otherwise', async () => {
    await bindOnlineCid({ uid: alice.account.uid, input: { cid: 'bal-1111-2222-3333' }, now: NOW, users, identity });
    assert.equal(users.findByUid(alice.account.uid).onlineCid, 'bal-1111-2222-3333');
    // repeated binding keeps the first ID
    await bindOnlineCid({ uid: alice.account.uid, input: { cid: 'bal-9999-8888-7777' }, now: NOW, users, identity });
    assert.equal(users.findByUid(alice.account.uid).onlineCid, 'bal-1111-2222-3333');

    // another account cannot claim an already bound ID
    const cid = ensureOnlineCid({ uid: bob.account.uid, candidateCid: 'bal-1111-2222-3333', now: NOW, users, identity });
    assert.notEqual(cid, 'bal-1111-2222-3333');
    assert.equal(users.findByUid(bob.account.uid).onlineCid, cid);

    // invalid candidate → generated bal-xxxx-xxxx-xxxx
    const carol = await register({ input: { username: 'carol', nickname: 'Carol', password: PASS }, now: NOW, users, sessions, invites, identity, regMode: 'open' });
    const generated = ensureOnlineCid({ uid: carol.account.uid, candidateCid: 'bad cid!', now: NOW, users, identity });
    assert.match(generated, /^bal-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}$/);
  });
});

describe('account purge clears linked online records (in-memory fakes)', () => {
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
    // The first registered account is the owner (which can never be deleted), so the purge
    // target is a second, regular account.
    await register({ input: { username: 'owner', nickname: 'Owner', password: PASS }, now: NOW, users, sessions, invites, identity, regMode: 'open' });
    alice = await register({ input: { username: 'alice', nickname: 'Alice', password: PASS }, now: NOW, users, sessions, invites, identity, regMode: 'open' });
    users.setOnlineCid({ uid: alice.account.uid, onlineCid: 'bal-aaaa-bbbb-cccc', updatedAt: NOW });
  });

  test('expired grace period calls /api/leave with deleteScores before purging', async () => {
    await requestAccountDeletion({ uid: alice.account.uid, now: NOW, users, sessions, graceDays: 7 });
    const due = new Date(Date.parse(NOW) + 8 * DAY).toISOString();
    const res = await purgeExpiredAccounts({ now: due, users, online });
    assert.equal(res.purged, 1);
    assert.deepEqual(online.calls, [{ method: 'leave', params: { cid: 'bal-aaaa-bbbb-cccc', deleteScores: true } }]);
    assert.equal(users.findByUid(alice.account.uid), null);
  });

  test('online failure keeps the account for the next sweep; admin purge surfaces the error', async () => {
    await requestAccountDeletion({ uid: alice.account.uid, now: NOW, users, sessions, graceDays: 7 });
    online.fail = true;
    const due = new Date(Date.parse(NOW) + 8 * DAY).toISOString();
    const res = await purgeExpiredAccounts({ now: due, users, online });
    assert.equal(res.purged, 0);
    assert.notEqual(users.findByUid(alice.account.uid), null);

    await assert.rejects(
      () => adminPurgeAccount({ uid: alice.account.uid, users, online }),
      (e) => e instanceof DomainError && e.code === 'online unavailable' && e.status === 503,
    );
    assert.notEqual(users.findByUid(alice.account.uid), null);

    online.fail = false;
    const done = await adminPurgeAccount({ uid: alice.account.uid, users, online });
    assert.equal(done.ok, true);
    assert.equal(users.findByUid(alice.account.uid), null);
  });
});

// ---------------------------------------------------------------------------
// HTTP surface (real Express app, in-memory online board stub — no network)
// ---------------------------------------------------------------------------

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'balatro-rename-test-'));
const onlineBoard = new InMemoryOnlineBoard();
const app = createApplication({
  argv: ['--data-dir', dataDir, '--host', '127.0.0.1', '--port', '0'],
  online: onlineBoard,
});
const { port } = await app.server.start();
const base = `http://127.0.0.1:${port}`;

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
  const raw = res.headers.get('set-cookie') || '';
  return raw.split(';')[0];
}

describe('HTTP: rename nickname and online binding', () => {
  let aliceCookie;
  let adminCookie;
  let bobCookie;

  test('rename requires login, enforces cooldown + uniqueness, and shows on the account/status', async () => {
    assert.equal((await call('POST', '/api/local/session/nickname', { json: { nickname: 'X1' } })).status, 401);
    assert.equal((await call('POST', '/api/local/online/bind', { json: { cid: 'bal-1111-2222-3333' } })).status, 401);

    const admin = await call('POST', '/api/local/session/register', { json: { username: 'admin', nickname: 'Admin', password: PASS } });
    adminCookie = cookieOf(admin);
    const alice = await call('POST', '/api/local/session/register', { json: { username: 'alice', nickname: 'Alice', password: PASS } });
    aliceCookie = cookieOf(alice);
    const bob = await call('POST', '/api/local/session/register', { json: { username: 'bob', nickname: 'Bob', password: PASS } });
    bobCookie = cookieOf(bob);

    // binding adopts the browser cloud ID (repeat is idempotent); another account cannot claim it
    const bind = await call('POST', '/api/local/online/bind', { cookie: aliceCookie, json: { cid: 'bal-1111-2222-3333' } });
    assert.equal(bind.status, 200);
    assert.equal((await call('POST', '/api/local/online/bind', { cookie: bobCookie, json: { cid: 'bal-1111-2222-3333' } })).status, 200);

    onlineBoard.calls.length = 0;
    const renamed = await call('POST', '/api/local/session/nickname', { cookie: aliceCookie, json: { nickname: 'Alicia' } });
    assert.equal(renamed.status, 200);
    assert.equal(renamed.json.account.nickname, 'Alicia');
    assert.equal(renamed.json.account.online_linked, true);
    assert.ok(renamed.json.account.last_rename_at);
    // the bound account's online board name is renamed together
    assert.deepEqual(onlineBoard.calls, [{ method: 'rename', params: { cid: 'bal-1111-2222-3333', name: 'Alicia' } }]);

    const status = await call('GET', '/api/local/status', { cookie: aliceCookie });
    assert.equal(status.json.account.nickname, 'Alicia');
    assert.equal(status.json.rename_cooldown_days, 7);

    // second rename within the cooldown is rejected with remaining days
    const tooSoon = await call('POST', '/api/local/session/nickname', { cookie: aliceCookie, json: { nickname: 'Alicia2' } });
    assert.equal(tooSoon.status, 409);
    assert.equal(tooSoon.json.error, 'rename cooldown');
    assert.equal(tooSoon.json.remain_days, 7);

    // admin turns the cooldown off → rename allowed; taken name still rejected
    const put = await call('PUT', '/api/local/admin/settings', { cookie: adminCookie, json: { rename_cooldown_days: 0 } });
    assert.equal(put.status, 200);
    assert.equal(put.json.settings.rename_cooldown_days, 0);
    onlineBoard.calls.length = 0;
    const free = await call('POST', '/api/local/session/nickname', { cookie: aliceCookie, json: { nickname: 'Alicia2' } });
    assert.equal(free.status, 200);
    assert.deepEqual(onlineBoard.calls, [{ method: 'rename', params: { cid: 'bal-1111-2222-3333', name: 'Alicia2' } }]);
    onlineBoard.calls.length = 0;
    const taken = await call('POST', '/api/local/session/nickname', { cookie: aliceCookie, json: { nickname: 'bob' } });
    assert.equal(taken.status, 409);
    assert.equal(taken.json.error, 'nickname taken');
    assert.equal(onlineBoard.calls.length, 0);

    // an unreachable online board blocks the local rename and leaves the name untouched
    onlineBoard.fail = true;
    const down = await call('POST', '/api/local/session/nickname', { cookie: aliceCookie, json: { nickname: 'Alicia3' } });
    assert.equal(down.status, 503);
    assert.equal(down.json.error, 'online unavailable');
    assert.equal((await call('GET', '/api/local/status', { cookie: aliceCookie })).json.account.nickname, 'Alicia2');
    onlineBoard.fail = false;

    // local boards show the new nickname automatically
    const board = await call('GET', '/api/local/leaderboard');
    assert.equal(board.status, 200);
  });

  test('online proxy: reads pass the account nickname as me and writes use the bound cloud ID', async () => {
    onlineBoard.calls.length = 0;
    const anonymous = await call('GET', '/api/local/online/leaderboard?n=5&expand=1');
    assert.equal(anonymous.status, 200);
    assert.deepEqual(onlineBoard.calls.at(-1), { method: 'listLeaderboard', params: { n: '5', expand: '1' } });

    const mine = await call('GET', '/api/local/online/leaderboard?n=5', { cookie: aliceCookie });
    assert.equal(mine.status, 200);
    assert.deepEqual(onlineBoard.calls.at(-1), { method: 'listLeaderboard', params: { n: '5', me: 'Alicia2' } });

    assert.equal((await call('POST', '/api/local/online/leaderboard', { json: { ante: 3, score: 10 } })).status, 401);
    const submit = await call('POST', '/api/local/online/leaderboard', { cookie: aliceCookie, json: { ante: 3, score: 10 } });
    assert.equal(submit.status, 200);
    assert.deepEqual(onlineBoard.calls.at(-1), {
      method: 'submitScore',
      params: { ante: 3, score: 10, name: 'Alicia2', cid: 'bal-1111-2222-3333' },
    });

    assert.equal((await call('GET', '/api/local/online/progress')).status, 200);
    assert.deepEqual(onlineBoard.calls.at(-1).method, 'getProgress');
    const progress = await call('POST', '/api/local/online/progress', { cookie: aliceCookie, json: { unlocked: [1, 2] } });
    assert.equal(progress.status, 200);
    assert.deepEqual(onlineBoard.calls.at(-1), {
      method: 'submitProgress',
      params: { unlocked: [1, 2], name: 'Alicia2', cid: 'bal-1111-2222-3333' },
    });

    // bob's conflicting bind got a freshly generated cloud ID, not alice's
    const bobLeave = await call('POST', '/api/local/online/leave', { cookie: bobCookie, json: {} });
    assert.equal(bobLeave.status, 200);
    const leave = onlineBoard.calls.at(-1);
    assert.equal(leave.method, 'leave');
    assert.match(leave.params.cid, /^bal-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}$/);
    assert.notEqual(leave.params.cid, 'bal-1111-2222-3333');
    assert.equal(leave.params.deleteScores, true);

    // proxy failures surface as 503 online unavailable
    onlineBoard.fail = true;
    const offline = await call('GET', '/api/local/online/leaderboard');
    assert.equal(offline.status, 503);
    assert.equal(offline.json.error, 'online unavailable');
    onlineBoard.fail = false;
  });
});
