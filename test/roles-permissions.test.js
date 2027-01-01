import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeEach, describe, test } from 'bun:test';
import { Database } from 'bun:sqlite';

import { SqliteDatabase } from '../src/adapters/persistence/sqlite/sqlite-database.js';
import { SqliteUserRepository } from '../src/adapters/persistence/sqlite/sqlite-user-repository.js';
import { ConflictError, DomainError, NotFoundError, ValidationError } from '../src/domain/errors.js';
import { hasPermission, normalizePermissions, permissionsOf, PERMISSIONS, roleOf } from '../src/domain/roles.js';
import { register } from '../src/application/use-cases/register.js';
import { getSession } from '../src/application/use-cases/get-session.js';
import { requestAccountDeletion } from '../src/application/use-cases/request-account-deletion.js';
import { adminUpdateAccount } from '../src/application/use-cases/admin-update-account.js';
import { adminSetAccountLocked } from '../src/application/use-cases/admin-set-account-locked.js';
import { adminPurgeAccount } from '../src/application/use-cases/admin-purge-account.js';
import { adminSetAccountRole } from '../src/application/use-cases/admin-set-account-role.js';
import { adminTransferOwner } from '../src/application/use-cases/admin-transfer-owner.js';
import { ensureOwner } from '../src/application/use-cases/ensure-owner.js';
import {
  InMemoryIdentity,
  InMemoryInviteRepository,
  InMemoryOnlineBoard,
  InMemorySessionRepository,
  InMemoryUserRepository,
} from './helpers/fakes.js';
import { createApplication } from '../src/main.js';

const NOW = '2027-01-01T10:00:00Z';
const PASS = 'correct horse battery';
const OWNER_ACTOR = { role: 'owner' };

function makeRepos() {
  return {
    users: new InMemoryUserRepository(),
    sessions: new InMemorySessionRepository(),
    invites: new InMemoryInviteRepository(),
    identity: new InMemoryIdentity(),
    online: new InMemoryOnlineBoard(),
  };
}

async function reg(repos, nickname) {
  return register({
    input: { username: nickname.toLowerCase(), nickname, password: PASS },
    now: NOW,
    users: repos.users,
    sessions: repos.sessions,
    invites: repos.invites,
    identity: repos.identity,
    regMode: 'open',
  });
}

// ---------------------------------------------------------------------------
// Domain rules
// ---------------------------------------------------------------------------

describe('domain roles & permissions', () => {
  test('roleOf / permissionsOf / normalizePermissions', () => {
    assert.equal(roleOf(null), 'player');
    assert.equal(roleOf({ isAdmin: true }), 'admin');
    assert.equal(roleOf({ role: 'owner' }), 'owner');
    assert.equal(hasPermission({ role: 'owner' }, 'settings'), true);
    assert.equal(hasPermission({ role: 'admin', permissions: ['accounts'] }, 'accounts'), true);
    assert.equal(hasPermission({ role: 'admin', permissions: ['accounts'] }, 'settings'), false);
    assert.equal(hasPermission({ role: 'player' }, 'accounts'), false);
    assert.deepEqual(permissionsOf({ role: 'owner' }), PERMISSIONS);
    assert.deepEqual(permissionsOf({ role: 'admin', permissions: ['tickets', 'accounts', 'tickets'] }), ['accounts', 'tickets']);
    assert.deepEqual(normalizePermissions(['tickets', 'accounts', 'tickets']), ['tickets', 'accounts']);
    assert.equal(normalizePermissions(['nope']), null);
    assert.equal(normalizePermissions('accounts'), null);
    assert.deepEqual(normalizePermissions(null), []);
  });
});

// ---------------------------------------------------------------------------
// Use cases (in-memory fakes)
// ---------------------------------------------------------------------------

describe('role and ownership use cases (in-memory fakes)', () => {
  let repos;
  let owner;
  let alice;
  let bob;
  let ownerActor;
  let ownerUid;

  beforeEach(async () => {
    repos = makeRepos();
    owner = await reg(repos, 'Owner');
    alice = await reg(repos, 'Alice');
    bob = await reg(repos, 'Bob');
    ownerUid = owner.account.uid;
    ownerActor = { uid: ownerUid, role: 'owner', permissions: PERMISSIONS };
  });

  test('the first registration bootstraps the owner; later ones are players without permissions', () => {
    assert.equal(owner.account.role, 'owner');
    assert.equal(owner.account.isAdmin, true);
    assert.equal(alice.account.role, 'player');
    assert.equal(alice.account.isAdmin, false);
    assert.equal(repos.users.findByUid(ownerUid).role, 'owner');
    assert.equal(repos.users.findByUid(alice.account.uid).role, 'player');
  });

  test('ensureOwner: promotes the earliest admin, or the earliest account when no admin exists', () => {
    assert.equal(ensureOwner({ users: repos.users, now: NOW }).promoted, null); // already has an owner

    const empty = makeRepos();
    assert.equal(ensureOwner({ users: empty.users, now: NOW }).promoted, null);

    const legacy = makeRepos();
    legacy.users.create({ uid: 'p1', nickname: 'P1', role: 'player', passSalt: 's', passHash: 'h', createdAt: '2026-01-01', updatedAt: '2026-01-01' });
    legacy.users.create({ uid: 'a1', nickname: 'A1', role: 'admin', permissions: ['accounts'], passSalt: 's', passHash: 'h', createdAt: '2026-01-02', updatedAt: '2026-01-02' });
    legacy.users.create({ uid: 'a2', nickname: 'A2', role: 'admin', permissions: ['tickets'], passSalt: 's', passHash: 'h', createdAt: '2026-01-03', updatedAt: '2026-01-03' });
    assert.equal(ensureOwner({ users: legacy.users, now: NOW }).promoted, 'a1');
    assert.equal(legacy.users.findByUid('a1').role, 'owner');
    assert.equal(legacy.users.findByUid('a2').role, 'admin');
    assert.equal(ensureOwner({ users: legacy.users, now: NOW }).promoted, null); // stable once fixed

    const playersOnly = makeRepos();
    playersOnly.users.create({ uid: 'p1', nickname: 'P1', role: 'player', passSalt: 's', passHash: 'h', createdAt: '2026-01-01', updatedAt: '2026-01-01' });
    playersOnly.users.create({ uid: 'p2', nickname: 'P2', role: 'player', passSalt: 's', passHash: 'h', createdAt: '2026-01-02', updatedAt: '2026-01-02' });
    assert.equal(ensureOwner({ users: playersOnly.users, now: NOW }).promoted, 'p1');
    assert.equal(playersOnly.users.findByUid('p1').role, 'owner');
  });

  test('the owner cannot be deleted from the personal center; players can', async () => {
    await assert.rejects(
      () => requestAccountDeletion({ uid: ownerUid, now: NOW, users: repos.users, sessions: repos.sessions, graceDays: 7 }),
      (e) => e instanceof ConflictError && e.code === 'cannot delete owner',
    );
    const ok = await requestAccountDeletion({ uid: alice.account.uid, now: NOW, users: repos.users, sessions: repos.sessions, graceDays: 7 });
    assert.equal(ok.ok, true);
  });

  test('owner grants and revokes co-admin roles with a permission list', async () => {
    const granted = await adminSetAccountRole({
      uid: alice.account.uid, role: 'admin', permissions: ['accounts', 'tickets'],
      actor: ownerActor, now: NOW, users: repos.users,
    });
    assert.deepEqual(granted, { ok: true, role: 'admin', permissions: ['accounts', 'tickets'] });
    const stored = repos.users.findByUid(alice.account.uid);
    assert.equal(stored.role, 'admin');
    assert.deepEqual(stored.permissions, ['accounts', 'tickets']);

    // session view carries role + effective permissions, so permission checks react immediately
    const session = await getSession({
      sessionToken: alice.token, users: repos.users, sessions: repos.sessions, identity: repos.identity, now: NOW,
    });
    assert.equal(session.isAdmin, true);
    assert.equal(session.role, 'admin');
    assert.deepEqual(session.permissions, ['accounts', 'tickets']);

    const revoked = await adminSetAccountRole({
      uid: alice.account.uid, role: 'player', permissions: ['settings'],
      actor: ownerActor, now: NOW, users: repos.users,
    });
    assert.deepEqual(revoked, { ok: true, role: 'player', permissions: [] });
    assert.equal(repos.users.findByUid(alice.account.uid).role, 'player');

    await assert.rejects(
      () => adminSetAccountRole({ uid: ownerUid, role: 'player', actor: ownerActor, now: NOW, users: repos.users }),
      (e) => e instanceof ConflictError && e.code === 'cannot modify owner',
    );
    await assert.rejects(
      () => adminSetAccountRole({ uid: alice.account.uid, role: 'admin', permissions: ['bogus'], actor: ownerActor, now: NOW, users: repos.users }),
      (e) => e instanceof ValidationError && e.code === 'invalid permission',
    );
    await assert.rejects(
      () => adminSetAccountRole({ uid: alice.account.uid, role: 'superuser', actor: ownerActor, now: NOW, users: repos.users }),
      (e) => e instanceof ValidationError && e.code === 'invalid role',
    );
    await assert.rejects(
      () => adminSetAccountRole({ uid: 'ghost', role: 'admin', actor: ownerActor, now: NOW, users: repos.users }),
      NotFoundError,
    );
  });

  test('a co-admin with the admins permission cannot change itself nor grant permissions it lacks', async () => {
    await adminSetAccountRole({
      uid: alice.account.uid, role: 'admin', permissions: ['admins', 'tickets'],
      actor: ownerActor, now: NOW, users: repos.users,
    });
    const aliceActor = { uid: alice.account.uid, role: 'admin', permissions: ['admins', 'tickets'] };

    await assert.rejects(
      () => adminSetAccountRole({ uid: alice.account.uid, role: 'player', actor: aliceActor, now: NOW, users: repos.users }),
      (e) => e instanceof ConflictError && e.code === 'cannot modify self',
    );
    await assert.rejects(
      () => adminSetAccountRole({ uid: bob.account.uid, role: 'admin', permissions: ['settings'], actor: aliceActor, now: NOW, users: repos.users }),
      (e) => e instanceof ConflictError && e.code === 'cannot grant permission',
    );
    const ok = await adminSetAccountRole({ uid: bob.account.uid, role: 'admin', permissions: ['tickets'], actor: aliceActor, now: NOW, users: repos.users });
    assert.equal(ok.ok, true);
    assert.equal(repos.users.findByUid(bob.account.uid).role, 'admin');
    await assert.rejects(
      () => adminSetAccountRole({ uid: ownerUid, role: 'player', actor: aliceActor, now: NOW, users: repos.users }),
      (e) => e instanceof ConflictError && e.code === 'cannot modify owner',
    );
  });

  test('co-admins cannot edit, lock or delete the owner account; the owner self-guards still hold', async () => {
    await adminSetAccountRole({
      uid: alice.account.uid, role: 'admin', permissions: ['accounts', 'admins'],
      actor: ownerActor, now: NOW, users: repos.users,
    });
    const aliceActor = { uid: alice.account.uid, role: 'admin', permissions: ['accounts', 'admins'] };

    await assert.rejects(
      () => adminUpdateAccount({
        uid: ownerUid, input: { email: 'x@example.com' }, actor: aliceActor, now: NOW,
        users: repos.users, sessions: repos.sessions, identity: repos.identity,
      }),
      (e) => e instanceof ConflictError && e.code === 'cannot modify owner',
    );
    await assert.rejects(
      () => adminSetAccountLocked({ uid: ownerUid, locked: true, actor: aliceActor, now: NOW, users: repos.users, sessions: repos.sessions }),
      (e) => e instanceof ConflictError && e.code === 'cannot modify owner',
    );
    await assert.rejects(
      () => adminPurgeAccount({ uid: ownerUid, actor: aliceActor, users: repos.users, online: repos.online }),
      (e) => e instanceof ConflictError && e.code === 'cannot delete owner',
    );
    assert.equal(repos.users.findByUid(ownerUid).email, null);
    assert.equal(repos.users.findByUid(ownerUid).lockedAt, null);

    // the owner itself may still edit its account, but never lock or delete itself
    const edited = await adminUpdateAccount({
      uid: ownerUid, input: { email: 'owner@example.com' }, actor: ownerActor, now: NOW,
      users: repos.users, sessions: repos.sessions, identity: repos.identity,
    });
    assert.equal(edited.ok, true);
    await assert.rejects(
      () => adminSetAccountLocked({ uid: ownerUid, locked: true, actorUid: ownerUid, actor: ownerActor, now: NOW, users: repos.users, sessions: repos.sessions }),
      (e) => e instanceof ConflictError && e.code === 'cannot lock self',
    );
    await assert.rejects(
      () => adminPurgeAccount({ uid: ownerUid, actorUid: ownerUid, actor: ownerActor, users: repos.users, online: repos.online }),
      (e) => e instanceof ConflictError && e.code === 'cannot delete self',
    );

    // a co-admin can still manage ordinary accounts
    const locked = await adminSetAccountLocked({ uid: bob.account.uid, locked: true, actor: aliceActor, now: NOW, users: repos.users, sessions: repos.sessions });
    assert.equal(locked.locked, true);
    const purged = await adminPurgeAccount({ uid: bob.account.uid, actor: aliceActor, users: repos.users, online: repos.online });
    assert.equal(purged.ok, true);
  });

  test('ownership transfer: the owner becomes a player, the target becomes the owner', async () => {
    const alicePlayer = { uid: alice.account.uid, role: 'player', permissions: [] };
    await assert.rejects(
      () => adminTransferOwner({ uid: bob.account.uid, actor: alicePlayer, now: NOW, users: repos.users }),
      (e) => e instanceof DomainError && e.status === 403,
    );
    await assert.rejects(
      () => adminTransferOwner({ uid: ownerUid, actor: ownerActor, now: NOW, users: repos.users }),
      (e) => e instanceof ConflictError && e.code === 'cannot transfer to self',
    );
    await assert.rejects(
      () => adminTransferOwner({ uid: 'ghost', actor: ownerActor, now: NOW, users: repos.users }),
      NotFoundError,
    );

    // locked or pending-deletion targets are refused (no owner who cannot sign in / is about to vanish)
    repos.users.setLocked({ uid: bob.account.uid, lockedAt: NOW, updatedAt: NOW });
    await assert.rejects(
      () => adminTransferOwner({ uid: bob.account.uid, actor: ownerActor, now: NOW, users: repos.users }),
      (e) => e instanceof ConflictError && e.code === 'target unavailable',
    );
    repos.users.setLocked({ uid: bob.account.uid, lockedAt: null, updatedAt: NOW });
    repos.users.setPurgeAt({ uid: bob.account.uid, purgeAt: '2027-01-05T00:00:00Z', updatedAt: NOW });
    await assert.rejects(
      () => adminTransferOwner({ uid: bob.account.uid, actor: ownerActor, now: NOW, users: repos.users }),
      (e) => e instanceof ConflictError && e.code === 'target unavailable',
    );

    const res = await adminTransferOwner({ uid: alice.account.uid, actor: ownerActor, now: NOW, users: repos.users });
    assert.deepEqual(res, { ok: true, owner_uid: alice.account.uid });
    assert.equal(repos.users.findByUid(ownerUid).role, 'player');
    assert.equal(repos.users.findByUid(alice.account.uid).role, 'owner');
    assert.equal(hasPermission(repos.users.findByUid(alice.account.uid), 'settings'), true);

    // the former owner can now be deleted; the new owner cannot
    await assert.rejects(
      () => requestAccountDeletion({ uid: alice.account.uid, now: NOW, users: repos.users, sessions: repos.sessions, graceDays: 7 }),
      (e) => e instanceof ConflictError && e.code === 'cannot delete owner',
    );
    const del = await requestAccountDeletion({ uid: ownerUid, now: NOW, users: repos.users, sessions: repos.sessions, graceDays: 7 });
    assert.equal(del.ok, true);
  });
});

// ---------------------------------------------------------------------------
// Legacy database migration (is_admin → role / permissions)
// ---------------------------------------------------------------------------

describe('legacy is_admin database migration to roles', () => {
  test('earliest legacy admin becomes owner; other admins become co-admins with every permission', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'balatro-roles-migrate-'));
    const file = path.join(dir, 'balatro.db');
    try {
      const raw = new Database(file);
      raw.exec(`
        CREATE TABLE users (
          uid TEXT PRIMARY KEY, nickname TEXT NOT NULL UNIQUE, email TEXT UNIQUE, is_admin INTEGER NOT NULL DEFAULT 0,
          pass_salt TEXT NOT NULL, pass_hash TEXT NOT NULL, purge_at TEXT, last_rename_at TEXT, online_cid TEXT, locked_at TEXT,
          created_at TEXT NOT NULL, updated_at TEXT NOT NULL
        );
        CREATE TABLE sessions (token_hash TEXT PRIMARY KEY, uid TEXT NOT NULL, created_at TEXT NOT NULL, last_seen TEXT NOT NULL);
        INSERT INTO users VALUES ('u-old', 'OldPlayer', NULL, 0, 's', 'h', NULL, NULL, NULL, NULL, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
        INSERT INTO users VALUES ('u-admin2', 'AdminTwo', NULL, 1, 's', 'h', NULL, NULL, NULL, NULL, '2026-01-03T00:00:00Z', '2026-01-03T00:00:00Z');
        INSERT INTO users VALUES ('u-admin1', 'AdminOne', NULL, 1, 's', 'h', NULL, NULL, NULL, NULL, '2026-01-02T00:00:00Z', '2026-01-02T00:00:00Z');
      `);
      raw.close();

      const db = new SqliteDatabase(file);
      try {
        const users = new SqliteUserRepository({ db });
        const first = users.findByUid('u-admin1');
        const second = users.findByUid('u-admin2');
        const player = users.findByUid('u-old');
        assert.equal(first.role, 'owner');
        assert.equal(first.isAdmin, true);
        assert.equal(second.role, 'admin');
        assert.deepEqual(second.permissions, PERMISSIONS);
        assert.equal(player.role, 'player');
        assert.equal(player.isAdmin, false);
        assert.equal(users.countAdmins(), 2);
      } finally {
        db.close();
      }
      // Idempotent: reopening keeps the owner and the co-admin permissions intact.
      const reopened = new SqliteDatabase(file);
      try {
        const users = new SqliteUserRepository({ db: reopened });
        assert.equal(users.findByUid('u-admin1').role, 'owner');
        assert.deepEqual(users.findByUid('u-admin2').permissions, PERMISSIONS);
      } finally {
        reopened.close();
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

// ---------------------------------------------------------------------------
// HTTP surface (real Express app, in-memory online board stub — no network)
// ---------------------------------------------------------------------------

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'balatro-roles-http-'));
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

describe('HTTP: roles, permissions and owner protection', () => {
  let ownerCookie;
  let ownerUid;
  let aliceCookie;
  let aliceUid;
  let bobCookie;
  let bobUid;

  test('owner grants co-admin permissions; endpoints enforce them; the owner cannot be touched', async () => {
    const owner = await call('POST', '/api/local/session/register', { json: { username: 'owner', nickname: 'Owner', password: PASS } });
    assert.equal(owner.status, 201);
    ownerCookie = cookieOf(owner);
    ownerUid = owner.json.account.uid;
    const alice = await call('POST', '/api/local/session/register', { json: { username: 'alice', nickname: 'Alice', password: PASS } });
    aliceCookie = cookieOf(alice);
    aliceUid = alice.json.account.uid;
    const bob = await call('POST', '/api/local/session/register', { json: { username: 'bob', nickname: 'Bob', password: PASS } });
    bobCookie = cookieOf(bob);
    bobUid = bob.json.account.uid;

    // new accounts are players; the admin surface is closed to them
    assert.equal((await call('GET', '/api/local/admin/accounts', { cookie: aliceCookie })).status, 403);
    assert.equal((await call('POST', '/api/local/admin/accounts/role', { cookie: aliceCookie, json: { uid: bobUid, role: 'admin' } })).status, 403);

    // owner grants Alice a co-admin role with accounts + admins
    const granted = await call('POST', '/api/local/admin/accounts/role', {
      cookie: ownerCookie, json: { uid: aliceUid, role: 'admin', permissions: ['accounts', 'admins'] },
    });
    assert.equal(granted.status, 200);
    assert.deepEqual(granted.json, { ok: true, role: 'admin', permissions: ['accounts', 'admins'] });

    const probe = await call('GET', '/api/local/admin/session', { cookie: aliceCookie });
    assert.deepEqual(probe.json, { ok: true, admin: true, owner: false, role: 'admin', permissions: ['accounts', 'admins'] });

    // permission gates: account list allowed (accounts+admins), other areas forbidden
    assert.equal((await call('GET', '/api/local/admin/accounts', { cookie: aliceCookie })).status, 200);
    assert.equal((await call('GET', '/api/local/admin/settings', { cookie: aliceCookie })).status, 403);
    assert.equal((await call('GET', '/api/local/admin/scores', { cookie: aliceCookie })).status, 403);
    assert.equal((await call('GET', '/api/local/admin/tickets', { cookie: aliceCookie })).status, 403);
    assert.equal((await call('GET', '/api/local/admin/invites', { cookie: aliceCookie })).status, 403);

    // the co-admin cannot touch the owner account in any way
    const editOwner = await call('POST', '/api/local/admin/accounts/update', { cookie: aliceCookie, json: { uid: ownerUid, email: 'x@example.com' } });
    assert.equal(editOwner.status, 409);
    assert.equal(editOwner.json.error, 'cannot modify owner');
    const lockOwner = await call('POST', '/api/local/admin/accounts/lock', { cookie: aliceCookie, json: { uid: ownerUid, locked: true } });
    assert.equal(lockOwner.status, 409);
    assert.equal(lockOwner.json.error, 'cannot modify owner');
    const purgeOwner = await call('POST', '/api/local/admin/accounts/purge', { cookie: aliceCookie, json: { uid: ownerUid } });
    assert.equal(purgeOwner.status, 409);
    assert.equal(purgeOwner.json.error, 'cannot delete owner');
    const roleOwner = await call('POST', '/api/local/admin/accounts/role', { cookie: aliceCookie, json: { uid: ownerUid, role: 'player' } });
    assert.equal(roleOwner.status, 409);
    assert.equal(roleOwner.json.error, 'cannot modify owner');
    const transferByAdmin = await call('POST', '/api/local/admin/accounts/transfer-owner', { cookie: aliceCookie, json: { uid: aliceUid } });
    assert.equal(transferByAdmin.status, 403);

    // a co-admin cannot change its own role, nor grant permissions it does not hold
    const selfRole = await call('POST', '/api/local/admin/accounts/role', { cookie: aliceCookie, json: { uid: aliceUid, role: 'player' } });
    assert.equal(selfRole.status, 409);
    assert.equal(selfRole.json.error, 'cannot modify self');
    const overGrant = await call('POST', '/api/local/admin/accounts/role', { cookie: aliceCookie, json: { uid: bobUid, role: 'admin', permissions: ['settings'] } });
    assert.equal(overGrant.status, 409);
    assert.equal(overGrant.json.error, 'cannot grant permission');
    const bobAdmin = await call('POST', '/api/local/admin/accounts/role', { cookie: aliceCookie, json: { uid: bobUid, role: 'admin', permissions: ['accounts'] } });
    assert.equal(bobAdmin.status, 200);
    assert.deepEqual(bobAdmin.json, { ok: true, role: 'admin', permissions: ['accounts'] });

    // the owner probe reports full ownership; revocation takes effect on the next request
    const ownerProbe = await call('GET', '/api/local/admin/session', { cookie: ownerCookie });
    assert.equal(ownerProbe.json.owner, true);
    assert.equal(ownerProbe.json.role, 'owner');
    assert.deepEqual(ownerProbe.json.permissions, PERMISSIONS);
    const revoked = await call('POST', '/api/local/admin/accounts/role', { cookie: ownerCookie, json: { uid: aliceUid, role: 'player' } });
    assert.equal(revoked.status, 200);
    assert.deepEqual(revoked.json, { ok: true, role: 'player', permissions: [] });
    assert.equal((await call('GET', '/api/local/admin/accounts', { cookie: aliceCookie })).status, 403);
  });

  test('the owner cannot delete its account; ownership transfer moves every guard', async () => {
    // personal center: owner deletion refused, a regular player may still request deletion
    const ownerDel = await call('POST', '/api/local/session/delete', { cookie: ownerCookie });
    assert.equal(ownerDel.status, 409);
    assert.equal(ownerDel.json.error, 'cannot delete owner');
    const aliceDel = await call('POST', '/api/local/session/delete', { cookie: aliceCookie });
    assert.equal(aliceDel.status, 200);

    // a locked target cannot receive ownership; locking dropped Bob's session, so sign in again
    await call('POST', '/api/local/admin/accounts/lock', { cookie: ownerCookie, json: { uid: bobUid, locked: true } });
    const lockTarget = await call('POST', '/api/local/admin/accounts/transfer-owner', { cookie: ownerCookie, json: { uid: bobUid } });
    assert.equal(lockTarget.status, 409);
    assert.equal(lockTarget.json.error, 'target unavailable');
    assert.equal((await call('POST', '/api/local/admin/accounts/lock', { cookie: ownerCookie, json: { uid: bobUid, locked: false } })).status, 200);
    const relogin = await call('POST', '/api/local/session/login', { json: { account: 'bob', password: PASS } });
    assert.equal(relogin.status, 200);
    bobCookie = cookieOf(relogin);

    const transfer = await call('POST', '/api/local/admin/accounts/transfer-owner', { cookie: ownerCookie, json: { uid: bobUid } });
    assert.equal(transfer.status, 200);
    assert.deepEqual(transfer.json, { ok: true, owner_uid: bobUid });

    // the former owner is a plain player now: no panel access
    assert.equal((await call('GET', '/api/local/admin/session', { cookie: ownerCookie })).json.admin, false);
    assert.equal((await call('GET', '/api/local/admin/accounts', { cookie: ownerCookie })).status, 403);

    // the new owner has full control, is protected from deletion, and can purge the former owner
    const newOwnerProbe = await call('GET', '/api/local/admin/session', { cookie: bobCookie });
    assert.equal(newOwnerProbe.json.owner, true);
    const newOwnerDel = await call('POST', '/api/local/session/delete', { cookie: bobCookie });
    assert.equal(newOwnerDel.status, 409);
    assert.equal(newOwnerDel.json.error, 'cannot delete owner');
    const purgeFormer = await call('POST', '/api/local/admin/accounts/purge', { cookie: bobCookie, json: { uid: ownerUid } });
    assert.equal(purgeFormer.status, 200);
  });
});
