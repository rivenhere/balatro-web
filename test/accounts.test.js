import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, describe, test } from 'bun:test';
import { Database } from 'bun:sqlite';

import { SqliteDatabase } from '../src/adapters/persistence/sqlite/sqlite-database.js';
import { SqliteUserRepository } from '../src/adapters/persistence/sqlite/sqlite-user-repository.js';

import { UnauthorizedError, ValidationError, ConflictError, NotFoundError } from '../src/domain/errors.js';
import { requirePassword, accountIdentifier } from '../src/domain/password.js';
import { hashPassword, verifyPassword, createInviteCode, createUid } from '../src/infrastructure/crypto/identity.js';
import { register } from '../src/application/use-cases/register.js';
import { login } from '../src/application/use-cases/login.js';
import { getSession } from '../src/application/use-cases/get-session.js';
import { logout } from '../src/application/use-cases/logout.js';
import { changePassword } from '../src/application/use-cases/change-password.js';
import { requestAccountDeletion } from '../src/application/use-cases/request-account-deletion.js';
import { cancelAccountDeletion } from '../src/application/use-cases/cancel-account-deletion.js';
import { purgeExpiredAccounts } from '../src/application/use-cases/purge-expired-accounts.js';
import { createRateLimiter } from '../src/application/rate-limit.js';
import {
  InMemoryIdentity,
  InMemoryInviteRepository,
  InMemorySessionRepository,
  InMemoryUserRepository,
} from './helpers/fakes.js';

const NOW = '2026-12-30T10:00:00Z';
const DAY_MS = 86400000;
const PASS = 'correct horse battery';

describe('password rules', () => {
  test('requires 8-128 printable characters and rejects control characters', () => {
    assert.equal(requirePassword('12345678'), '12345678');
    assert.equal(requirePassword('a'.repeat(128)).length, 128);
    assert.throws(() => requirePassword('short'), ValidationError);
    assert.throws(() => requirePassword(''), ValidationError);
    assert.throws(() => requirePassword('a'.repeat(129)), ValidationError);
    assert.throws(() => requirePassword('pass\nword'), ValidationError);
  });

  test('login identifier trims and strips control characters', () => {
    assert.equal(accountIdentifier('  Alice\u0000  '), 'Alice');
    assert.equal(accountIdentifier(null), '');
  });
});

describe('password crypto (node:crypto adapter)', () => {
  test('salted PBKDF2 hash round-trips; wrong password and tampered salt/hash fail', () => {
    const a = hashPassword(PASS);
    const b = hashPassword(PASS);
    assert.match(a.saltHex, /^[0-9a-f]{32}$/);
    assert.match(a.hashHex, /^[0-9a-f]{64}$/);
    assert.notEqual(a.saltHex, b.saltHex);
    assert.notEqual(a.hashHex, b.hashHex);
    assert.equal(verifyPassword(PASS, a.saltHex, a.hashHex), true);
    assert.equal(verifyPassword('wrong password', a.saltHex, a.hashHex), false);
    assert.equal(verifyPassword(PASS, b.saltHex, a.hashHex), false);
    assert.equal(verifyPassword(PASS, '', a.hashHex), false);
    assert.equal(verifyPassword(PASS, a.saltHex, ''), false);
    assert.equal(a.hashHex.includes(PASS), false);
  });

  test('invite codes use the Crockford alphabet', () => {
    for (let i = 0; i < 20; i += 1) assert.match(createInviteCode(), /^INV-[0-9A-HJ-NP-TV-Z]{5}-[0-9A-HJ-NP-TV-Z]{5}-[0-9A-HJ-NP-TV-Z]{5}$/);
    assert.match(createUid(), /^[0-9a-f-]{36}$/);
  });
});

describe('account use cases (in-memory fakes)', () => {
  let users;
  let sessions;
  let invites;
  let identity;

  beforeEach(() => {
    users = new InMemoryUserRepository();
    sessions = new InMemorySessionRepository();
    invites = new InMemoryInviteRepository();
    identity = new InMemoryIdentity();
  });

  const doRegister = (input) => register({ input, now: NOW, users, sessions, invites, identity, regMode: 'open' });

  test('register creates the account with a password hash and opens a session', async () => {
    const result = await doRegister({ username: 'alice_01', nickname: 'Alice', email: 'a@b.co', password: PASS });
    assert.equal(result.ok, true);
    assert.equal('recoveryCode' in result, false);
    assert.deepEqual(result.account, {
      uid: result.account.uid,
      username: 'alice_01',
      nickname: 'Alice',
      email: 'a@b.co',
      isAdmin: true,
      role: 'owner',
      permissions: [],
    });
    const user = users.findByUid(result.account.uid);
    assert.equal(user.passHash, `hash(${PASS})`);
    assert.equal(user.username, 'alice_01');
    const session = await getSession({ sessionToken: result.token, users, sessions, identity, now: NOW });
    assert.equal(session.nickname, 'Alice');
    assert.equal(session.username, 'alice_01');
  });

  test('register rejects duplicate usernames/nicknames/emails, weak passwords and invalid fields', async () => {
    await doRegister({ username: 'alice', nickname: 'Alice', email: 'a@b.co', password: PASS });
    // username uniqueness is case-insensitive; nickname uniqueness is case-insensitive too
    await assert.rejects(
      () => doRegister({ username: 'ALICE', nickname: 'Other', password: PASS }),
      (e) => e instanceof ConflictError && e.code === 'username taken',
    );
    await assert.rejects(
      () => doRegister({ username: 'bob', nickname: 'alice', password: PASS }),
      (e) => e instanceof ConflictError && e.code === 'nickname taken',
    );
    await assert.rejects(() => doRegister({ username: 'bob', nickname: 'Bob', email: 'A@B.CO', password: PASS }), ConflictError);
    await assert.rejects(() => doRegister({ username: 'bob', nickname: 'Bob', email: 'not-an-email', password: PASS }), ValidationError);
    await assert.rejects(() => doRegister({ username: 'bob', nickname: 'Bob', password: 'short' }), ValidationError);
    await assert.rejects(() => doRegister({ username: 'bob', nickname: '', password: PASS }), ValidationError);
    await assert.rejects(() => doRegister({ username: 'bob', nickname: 'Evil<nick', password: PASS }), ValidationError);
    // username: 3-20 chars, starts with a letter, letters/digits/underscore only
    for (const bad of [undefined, '', 'ab', '1bob', 'bob!', 'b o b', 'a'.repeat(21), '中文名']) {
      await assert.rejects(
        () => doRegister({ username: bad, nickname: 'Bob', password: PASS }),
        (e) => e instanceof ValidationError && e.code === 'invalid username',
        String(bad),
      );
    }
  });

  test('invite mode requires a fresh one-time invite code (the bootstrap admin is exempt)', async () => {
    const bootstrap = await register({ input: { username: 'owner', nickname: 'Owner', password: PASS }, now: NOW, users, sessions, invites, identity, regMode: 'invite' });
    assert.equal(bootstrap.account.isAdmin, true);

    invites.create('INVITE-1', NOW);
    await assert.rejects(
      () => register({ input: { username: 'alice', nickname: 'Alice', password: PASS }, now: NOW, users, sessions, invites, identity, regMode: 'invite' }),
      (error) => error instanceof ValidationError && error.message === 'invite required',
    );
    await assert.rejects(
      () => register({ input: { username: 'alice', nickname: 'Alice', password: PASS, invite: 'NO-SUCH-CODE' }, now: NOW, users, sessions, invites, identity, regMode: 'invite' }),
      (error) => error instanceof ValidationError && error.message === 'invalid invite',
    );
    const ok = await register({ input: { username: 'alice', nickname: 'Alice', password: PASS, invite: 'INVITE-1' }, now: NOW, users, sessions, invites, identity, regMode: 'invite' });
    assert.equal(ok.ok, true);
    assert.equal(ok.account.isAdmin, false);
    await assert.rejects(
      () => register({ input: { username: 'bob', nickname: 'Bob', password: PASS, invite: 'INVITE-1' }, now: NOW, users, sessions, invites, identity, regMode: 'invite' }),
      (error) => error instanceof ValidationError && error.message === 'invalid invite',
    );
  });

  test('login by username or email + password; nickname no longer logs in; wrong passwords are uniform failures', async () => {
    await doRegister({ username: 'alice', nickname: 'AliceNick', email: 'a@b.co', password: PASS });
    const ok = await login({ input: { account: 'alice', password: PASS }, now: NOW, users, sessions, identity });
    assert.equal(ok.ok, true);
    assert.equal(ok.deletionCancelled, false);
    assert.equal(ok.account.username, 'alice');
    assert.equal(ok.account.nickname, 'AliceNick');
    const byCase = await login({ input: { account: 'ALICE', password: PASS }, now: NOW, users, sessions, identity });
    assert.equal(byCase.account.uid, ok.account.uid);
    const byEmail = await login({ input: { account: 'A@B.CO', password: PASS }, now: NOW, users, sessions, identity });
    assert.equal(byEmail.account.uid, ok.account.uid);
    // the display nickname is player-changeable and is not a login identifier
    await assert.rejects(
      () => login({ input: { account: 'AliceNick', password: PASS }, now: NOW, users, sessions, identity }),
      UnauthorizedError,
    );
    await assert.rejects(
      () => login({ input: { account: 'alice', password: 'wrong password' }, now: NOW, users, sessions, identity }),
      UnauthorizedError,
    );
    await assert.rejects(
      () => login({ input: { account: 'Ghost', password: PASS }, now: NOW, users, sessions, identity }),
      UnauthorizedError,
    );
    await assert.rejects(
      () => login({ input: { account: 'alice' }, now: NOW, users, sessions, identity }),
      ValidationError,
    );
  });

  test('logout removes only the caller session', async () => {
    const reg = await doRegister({ username: 'alice', nickname: 'Alice', password: PASS });
    await logout({ sessionToken: reg.token, sessions, identity });
    assert.equal(await getSession({ sessionToken: reg.token, users, sessions, identity, now: NOW }), null);
    await assert.rejects(() => logout({ sessionToken: reg.token, sessions, identity }), UnauthorizedError);
    assert.deepEqual(await logout({ sessionToken: null, sessions, identity }), { ok: true });
  });

  test('change password requires the old password and invalidates it', async () => {
    const reg = await doRegister({ username: 'alice', nickname: 'Alice', password: PASS });
    await assert.rejects(
      () => changePassword({ uid: reg.account.uid, input: { old_password: 'wrong password', new_password: 'new password' }, now: NOW, users, identity }),
      UnauthorizedError,
    );
    await assert.rejects(
      () => changePassword({ uid: reg.account.uid, input: { old_password: PASS, new_password: 'short' }, now: NOW, users, identity }),
      ValidationError,
    );
    await changePassword({ uid: reg.account.uid, input: { old_password: PASS, new_password: 'new password' }, now: NOW, users, identity });
    await assert.rejects(
      () => login({ input: { account: 'alice', password: PASS }, now: NOW, users, sessions, identity }),
      UnauthorizedError,
    );
    assert.equal((await login({ input: { account: 'alice', password: 'new password' }, now: NOW, users, sessions, identity })).ok, true);
  });

  test('deletion grace period: schedule, cancel by login, purge when due', async () => {
    // The owner account can never be deleted; the flow is exercised with a regular account.
    const owner = await doRegister({ username: 'owner', nickname: 'Owner', password: PASS });
    await assert.rejects(
      () => requestAccountDeletion({ uid: owner.account.uid, now: NOW, users, sessions, graceDays: 7 }),
      (error) => error instanceof ConflictError && error.code === 'cannot delete owner',
    );
    const reg = await doRegister({ username: 'alice', nickname: 'Alice', password: PASS });
    const deletion = await requestAccountDeletion({ uid: reg.account.uid, now: NOW, users, sessions, graceDays: 7 });
    assert.equal(deletion.purgeAt, new Date(Date.parse(NOW) + 7 * DAY_MS).toISOString());
    assert.equal(await getSession({ sessionToken: reg.token, users, sessions, identity, now: NOW }), null);
    assert.deepEqual(await purgeExpiredAccounts({ now: NOW, users }), { ok: true, purged: 0 });
    const back = await login({ input: { account: 'alice', password: PASS }, now: NOW, users, sessions, identity });
    assert.equal(back.deletionCancelled, true);
    assert.equal(users.findByUid(reg.account.uid).purgeAt, null);
    await requestAccountDeletion({ uid: reg.account.uid, now: NOW, users, sessions, graceDays: 7 });
    const after = new Date(Date.parse(NOW) + 8 * DAY_MS).toISOString();
    assert.deepEqual(await purgeExpiredAccounts({ now: after, users }), { ok: true, purged: 1 });
    assert.equal(users.findByUid(reg.account.uid), null);
    await assert.rejects(() => cancelAccountDeletion({ uid: reg.account.uid, now: after, users }), NotFoundError);
  });

  test('cancelAccountDeletion clears the deadline directly', async () => {
    await doRegister({ username: 'owner', nickname: 'Owner', password: PASS });
    const reg = await doRegister({ username: 'alice', nickname: 'Alice', password: PASS });
    await requestAccountDeletion({ uid: reg.account.uid, now: NOW, users, sessions, graceDays: 7 });
    await assert.deepEqual(await cancelAccountDeletion({ uid: reg.account.uid, now: NOW, users }), { ok: true });
    assert.equal(users.findByUid(reg.account.uid).purgeAt, null);
    await assert.rejects(
      () => cancelAccountDeletion({ uid: 'ghost', now: NOW, users }),
      NotFoundError,
    );
  });
});

describe('legacy recovery-code database migration', () => {
  test('drops old Ed25519/recovery-code accounts and their data, leaving password columns ready', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'balatro-migrate-'));
    const file = path.join(dir, 'balatro.db');
    try {
      const raw = new Database(file);
      raw.exec(`
        CREATE TABLE users (
          uid TEXT PRIMARY KEY, nickname TEXT NOT NULL UNIQUE, email TEXT, is_admin INTEGER NOT NULL DEFAULT 0,
          pubkey TEXT NOT NULL, privkey_enc TEXT NOT NULL, kdf_salt TEXT NOT NULL, nonce TEXT NOT NULL,
          recovery_hash TEXT NOT NULL, purge_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
        );
        CREATE TABLE sessions (token_hash TEXT PRIMARY KEY, uid TEXT NOT NULL, created_at TEXT NOT NULL, last_seen TEXT NOT NULL);
        CREATE TABLE user_runs (uid TEXT NOT NULL, slot INTEGER NOT NULL, score REAL NOT NULL, ante INTEGER NOT NULL DEFAULT 0,
          dollars INTEGER NOT NULL DEFAULT 0, rounds INTEGER NOT NULL DEFAULT 0, deck TEXT NOT NULL DEFAULT '', win INTEGER NOT NULL DEFAULT 0,
          date TEXT NOT NULL DEFAULT '', profile_name TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL, PRIMARY KEY (uid, slot));
        CREATE TABLE user_progress (uid TEXT NOT NULL, slot INTEGER NOT NULL, payload TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY (uid, slot));
        CREATE TABLE user_saves (uid TEXT NOT NULL, slot INTEGER NOT NULL, etag TEXT NOT NULL, payload BLOB NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY (uid, slot));
        INSERT INTO users VALUES ('old-1', 'LegacyOwner', NULL, 1, 'aa', 'bb', 'cc', 'dd', 'ee', NULL, '2026-01-01', '2026-01-01');
        INSERT INTO sessions VALUES ('s1', 'old-1', '2026-01-01', '2026-01-01');
        INSERT INTO user_runs VALUES ('old-1', 1, 999, 1, 0, 0, '', 0, '', '', '2026-01-01');
        INSERT INTO user_saves VALUES ('old-1', 1, 'etag', X'00', '2026-01-01');
      `);
      raw.close();

      const db = new SqliteDatabase(file);
      try {
        const users = new SqliteUserRepository({ db });
        const sessions = new InMemorySessionRepository();
        const invites = new InMemoryInviteRepository();
        const identity = new InMemoryIdentity();
        assert.equal(users.findByUid('old-1'), null);
        assert.equal(users.countAdmins(), 0);
        assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sessions').get().n, 0);
        assert.equal(db.prepare('SELECT COUNT(*) AS n FROM user_runs').get().n, 0);
        assert.equal(db.prepare('SELECT COUNT(*) AS n FROM user_saves').get().n, 0);
        // First password registration now bootstraps as admin with the freed nickname
        const reg = await register({
          input: { username: 'legacyowner', nickname: 'LegacyOwner', password: PASS },
          now: NOW, users, sessions, invites, identity, regMode: 'open',
        });
        assert.equal(reg.account.isAdmin, true);
      } finally {
        db.close();
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('rate limiter (fixed window)', () => {
  test('allows up to max per window, then blocks until reset', () => {
    const limiter = createRateLimiter({ windowMs: 60_000, max: 3 });
    const t0 = Date.parse(NOW);
    for (let i = 0; i < 3; i += 1) assert.equal(limiter.check('k', t0).allowed, true);
    const blocked = limiter.check('k', t0 + 1000);
    assert.equal(blocked.allowed, false);
    assert.equal(limiter.check('other', t0).allowed, true); // keys are isolated
    assert.equal(limiter.check('k', t0 + 60_001).allowed, true); // new window
    limiter.reset('k');
    assert.equal(limiter.check('k', t0 + 60_002).allowed, true);
  });
});
