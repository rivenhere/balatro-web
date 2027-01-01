import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeEach, describe, test } from 'bun:test';

import { createApplication } from '../src/main.js';
import { ConflictError, DomainError, NotFoundError, UnauthorizedError, ValidationError } from '../src/domain/errors.js';
import { register } from '../src/application/use-cases/register.js';
import { login } from '../src/application/use-cases/login.js';
import { getSession } from '../src/application/use-cases/get-session.js';
import { changeEmail } from '../src/application/use-cases/change-email.js';
import { adminUpdateAccount } from '../src/application/use-cases/admin-update-account.js';
import { adminSetAccountLocked } from '../src/application/use-cases/admin-set-account-locked.js';
import { adminPurgeAccount } from '../src/application/use-cases/admin-purge-account.js';
import {
  InMemoryIdentity,
  InMemoryInviteRepository,
  InMemoryOnlineBoard,
  InMemorySessionRepository,
  InMemoryUserRepository,
} from './helpers/fakes.js';

const NOW = '2027-01-01T10:00:00Z';
const PASS = 'correct horse battery';
const NEW_PASS = 'brand new password 123';
const DAY = 86400000;

function makeRepos() {
  return {
    users: new InMemoryUserRepository(),
    sessions: new InMemorySessionRepository(),
    invites: new InMemoryInviteRepository(),
    identity: new InMemoryIdentity(),
    online: new InMemoryOnlineBoard(),
  };
}

async function reg(repos, nickname, email, username = nickname.toLowerCase()) {
  const res = await register({
    input: { username, nickname, email, password: PASS },
    now: NOW,
    users: repos.users,
    sessions: repos.sessions,
    invites: repos.invites,
    identity: repos.identity,
    regMode: 'open',
  });
  return res;
}

// ---------------------------------------------------------------------------
// Use cases (in-memory fakes)
// ---------------------------------------------------------------------------

describe('email change use case (in-memory fakes)', () => {
  let repos;
  let alice;
  let bob;

  beforeEach(async () => {
    repos = makeRepos();
    alice = await reg(repos, 'Alice', 'alice@example.com');
    bob = await reg(repos, 'Bob', 'bob@example.com');
  });

  const setEmail = (email, overrides = {}) => changeEmail({
    uid: alice.account.uid, input: { email }, now: NOW, users: repos.users, ...overrides,
  });

  test('changes the email, ignores case-only edits and clears with blank/null', async () => {
    assert.deepEqual(await setEmail('alice2@example.com'), { ok: true, email: 'alice2@example.com' });
    assert.equal(repos.users.findByUid(alice.account.uid).email, 'alice2@example.com');

    // same address in another case is a no-op and keeps the stored casing
    assert.deepEqual(await setEmail('ALICE2@EXAMPLE.COM'), { ok: true, email: 'alice2@example.com' });
    assert.equal(repos.users.findByUid(alice.account.uid).email, 'alice2@example.com');

    assert.deepEqual(await setEmail(''), { ok: true, email: null });
    assert.equal(repos.users.findByUid(alice.account.uid).email, null);
    await setEmail('alice3@example.com');
    assert.deepEqual(await setEmail(null), { ok: true, email: null });
    assert.equal(repos.users.findByUid(alice.account.uid).email, null);

    // a missing email field leaves the address untouched
    await setEmail('alice4@example.com');
    const noField = await changeEmail({ uid: alice.account.uid, input: {}, now: NOW, users: repos.users });
    assert.deepEqual(noField, { ok: true, email: 'alice4@example.com' });
  });

  test('rejects invalid or taken emails and unknown accounts', async () => {
    await assert.rejects(() => setEmail('not-an-email'), ValidationError);
    await assert.rejects(() => setEmail('bob@example.com'), (e) => e instanceof ConflictError && e.code === 'email taken');
    await assert.rejects(
      () => changeEmail({ uid: 'ghost', input: { email: 'x@example.com' }, now: NOW, users: repos.users }),
      UnauthorizedError,
    );
    assert.equal(repos.users.findByUid(bob.account.uid).email, 'bob@example.com');
  });
});

describe('admin account edit use case (in-memory fakes)', () => {
  let repos;
  let alice;
  let bob;

  beforeEach(async () => {
    repos = makeRepos();
    alice = await reg(repos, 'Alice', 'alice@example.com');
    bob = await reg(repos, 'Bob', 'bob@example.com');
  });

  const update = (uid, input, overrides = {}) => adminUpdateAccount({
    uid, input, now: NOW, users: repos.users, sessions: repos.sessions, identity: repos.identity, online: repos.online, ...overrides,
  });

  test('updates nickname, email and resets the password, dropping every session of the account', async () => {
    const res = await update(alice.account.uid, { nickname: 'Alicia', email: 'alicia@example.com', password: NEW_PASS });
    assert.deepEqual(res, { ok: true });

    const user = repos.users.findByUid(alice.account.uid);
    assert.equal(user.nickname, 'Alicia');
    assert.equal(user.email, 'alicia@example.com');
    assert.equal(user.passHash, `hash(${NEW_PASS})`);
    // the old session is gone; the old password no longer works, the new one does
    assert.equal(await getSession({ sessionToken: alice.token, users: repos.users, sessions: repos.sessions, identity: repos.identity, now: NOW }), null);
    await assert.rejects(
      () => login({ input: { account: 'alice', password: PASS }, now: NOW, users: repos.users, sessions: repos.sessions, identity: repos.identity }),
      UnauthorizedError,
    );
    const byEmail = await login({ input: { account: 'alicia@example.com', password: NEW_PASS }, now: NOW, users: repos.users, sessions: repos.sessions, identity: repos.identity });
    assert.equal(byEmail.account.nickname, 'Alicia');
  });

  test('admin can change the username; it is validated and unique; login follows the new handle', async () => {
    await update(alice.account.uid, { username: 'alice_new' });
    assert.equal(repos.users.findByUid(alice.account.uid).username, 'alice_new');
    assert.equal(repos.users.findByUid(alice.account.uid).nickname, 'Alice');
    // old username no longer logs in; the new one does (case-insensitively) with the same password
    await assert.rejects(
      () => login({ input: { account: 'alice', password: PASS }, now: NOW, users: repos.users, sessions: repos.sessions, identity: repos.identity }),
      UnauthorizedError,
    );
    const back = await login({ input: { account: 'ALICE_NEW', password: PASS }, now: NOW, users: repos.users, sessions: repos.sessions, identity: repos.identity });
    assert.equal(back.account.uid, alice.account.uid);
    assert.equal(back.account.username, 'alice_new');
    // uniqueness is case-insensitive and format is enforced before anything is written
    await assert.rejects(
      () => update(alice.account.uid, { username: 'BOB' }),
      (e) => e instanceof ConflictError && e.code === 'username taken',
    );
    await assert.rejects(
      () => update(alice.account.uid, { username: '1bad' }),
      (e) => e instanceof ValidationError && e.code === 'invalid username',
    );
    await assert.rejects(() => update(alice.account.uid, { email: 'ok@example.com', username: 'x' }), ValidationError);
    assert.equal(repos.users.findByUid(alice.account.uid).email, 'alice@example.com');
    assert.equal(repos.users.findByUid(alice.account.uid).username, 'alice_new');
    // changing only the casing of your own username is allowed
    await update(alice.account.uid, { username: 'Alice_New' });
    assert.equal(repos.users.findByUid(alice.account.uid).username, 'Alice_New');
  });

  test('admin rename bypasses the self-service cooldown and does not stamp a new one', async () => {
    // the player renamed today: their own rename is locked for 7 days
    repos.users.updateNickname({ uid: alice.account.uid, nickname: 'Alice2', renamedAt: NOW, updatedAt: NOW });
    await assert.rejects(
      () => import('../src/application/use-cases/rename-account.js').then(({ renameAccount }) => renameAccount({
        uid: alice.account.uid, input: { nickname: 'Alice3' }, now: NOW, users: repos.users, cooldownDays: 7,
      })),
      (e) => e instanceof ConflictError && e.code === 'rename cooldown',
    );

    await update(alice.account.uid, { nickname: 'Alicia' });
    const user = repos.users.findByUid(alice.account.uid);
    assert.equal(user.nickname, 'Alicia');
    assert.equal(user.lastRenameAt, NOW); // untouched by the admin rename
  });

  test('validates inputs before applying anything; no-op without changes', async () => {
    await assert.rejects(() => update('ghost', { nickname: 'X' }), NotFoundError);
    await assert.rejects(() => update(alice.account.uid, { email: 'bad' }), ValidationError);
    await assert.rejects(() => update(alice.account.uid, { password: 'short' }), ValidationError);
    await assert.rejects(() => update(alice.account.uid, { nickname: 'Bob' }), (e) => e instanceof ConflictError && e.code === 'nickname taken');
    await assert.rejects(() => update(alice.account.uid, { email: 'bob@example.com' }), (e) => e instanceof ConflictError && e.code === 'email taken');
    // an invalid field aborts before the email/password are written
    await assert.rejects(() => update(alice.account.uid, { email: 'ok@example.com', nickname: '<bad>' }), ValidationError);
    assert.equal(repos.users.findByUid(alice.account.uid).email, 'alice@example.com');
    assert.equal(repos.users.findByUid(alice.account.uid).passHash, `hash(${PASS})`);

    assert.deepEqual(await update(alice.account.uid, {}), { ok: true });
    // clearing the email works from the admin panel too
    await update(alice.account.uid, { email: '' });
    assert.equal(repos.users.findByUid(alice.account.uid).email, null);
    assert.equal(repos.users.findByUid(bob.account.uid).email, 'bob@example.com');
  });

  test('linked online accounts rename on the online board first; an online rejection leaves the account untouched', async () => {
    repos.users.setOnlineCid({ uid: alice.account.uid, onlineCid: 'bal-aaaa-bbbb-cccc', updatedAt: NOW });

    repos.online.fail = true;
    await assert.rejects(
      () => update(alice.account.uid, { nickname: 'Alicia', email: 'alicia@example.com', password: NEW_PASS }),
      (e) => e instanceof DomainError && e.code === 'online unavailable' && e.status === 503,
    );
    const unchanged = repos.users.findByUid(alice.account.uid);
    assert.equal(unchanged.nickname, 'Alice');
    assert.equal(unchanged.email, 'alice@example.com');
    assert.equal(unchanged.passHash, `hash(${PASS})`);

    repos.online.fail = false;
    repos.online.calls.length = 0;
    await update(alice.account.uid, { nickname: 'Alicia', email: 'alicia@example.com' });
    assert.deepEqual(repos.online.calls, [{ method: 'rename', params: { cid: 'bal-aaaa-bbbb-cccc', name: 'Alicia' } }]);
    assert.equal(repos.users.findByUid(alice.account.uid).email, 'alicia@example.com');
  });
});

describe('admin account lock use case (in-memory fakes)', () => {
  let repos;
  let alice;

  beforeEach(async () => {
    repos = makeRepos();
    alice = await reg(repos, 'Alice');
  });

  const lock = (locked, overrides = {}) => adminSetAccountLocked({
    uid: alice.account.uid, locked, actorUid: 'admin-uid', now: NOW, users: repos.users, sessions: repos.sessions, ...overrides,
  });

  test('locking blocks login and drops sessions; unlocking restores login', async () => {
    assert.deepEqual(await lock(true), { ok: true, locked: true });
    assert.equal(repos.users.findByUid(alice.account.uid).lockedAt, NOW);
    assert.equal(await getSession({ sessionToken: alice.token, users: repos.users, sessions: repos.sessions, identity: repos.identity, now: NOW }), null);

    // correct password → account locked (403); wrong password stays a uniform invalid-credentials failure
    await assert.rejects(
      () => login({ input: { account: 'alice', password: PASS }, now: NOW, users: repos.users, sessions: repos.sessions, identity: repos.identity }),
      (e) => e instanceof DomainError && e.code === 'account locked' && e.status === 403,
    );
    await assert.rejects(
      () => login({ input: { account: 'alice', password: 'wrong password' }, now: NOW, users: repos.users, sessions: repos.sessions, identity: repos.identity }),
      UnauthorizedError,
    );

    assert.deepEqual(await lock(false), { ok: true, locked: false });
    assert.equal(repos.users.findByUid(alice.account.uid).lockedAt, null);
    const back = await login({ input: { account: 'alice', password: PASS }, now: NOW, users: repos.users, sessions: repos.sessions, identity: repos.identity });
    assert.equal(back.ok, true);
  });

  test('a stale session of a locked account is rejected by getSession and removed', async () => {
    repos.users.setLocked({ uid: alice.account.uid, lockedAt: NOW, updatedAt: NOW });
    // simulate a session that survived the lock (created outside the lock use case)
    const token = 'left-over-token';
    repos.sessions.create({
      tokenHash: repos.identity.hashToken(token),
      uid: alice.account.uid,
      createdAt: NOW,
      lastSeen: NOW,
    });
    assert.equal(await getSession({ sessionToken: token, users: repos.users, sessions: repos.sessions, identity: repos.identity, now: NOW }), null);
    assert.equal(repos.sessions.findByTokenHash(repos.identity.hashToken(token)), null);
  });

  test('admins cannot lock themselves; unknown accounts are not found', async () => {
    await assert.rejects(
      () => lock(true, { actorUid: alice.account.uid }),
      (e) => e instanceof ConflictError && e.code === 'cannot lock self',
    );
    assert.equal(repos.users.findByUid(alice.account.uid).lockedAt, null);

    await assert.rejects(() => lock(true, { uid: 'ghost' }), NotFoundError);
  });
});

// ---------------------------------------------------------------------------
// HTTP surface (real Express app, in-memory online board stub — no network)
// ---------------------------------------------------------------------------

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'balatro-account-admin-test-'));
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

describe('admin purge self guard (in-memory fakes)', () => {
  test('an admin cannot purge its own account; other accounts are still purgeable', async () => {
    const repos = makeRepos();
    const root = await reg(repos, 'Root');
    const other = await reg(repos, 'Other');

    await assert.rejects(
      () => adminPurgeAccount({ uid: root.account.uid, actorUid: root.account.uid, users: repos.users, online: repos.online }),
      (e) => e instanceof ConflictError && e.code === 'cannot delete self' && e.status === 409,
    );
    assert.notEqual(repos.users.findByUid(root.account.uid), null);

    // unknown target still reports 404 before the self guard
    await assert.rejects(
      () => adminPurgeAccount({ uid: 'ghost', actorUid: root.account.uid, users: repos.users, online: repos.online }),
      NotFoundError,
    );

    const done = await adminPurgeAccount({ uid: other.account.uid, actorUid: root.account.uid, users: repos.users, online: repos.online });
    assert.equal(done.ok, true);
    assert.equal(repos.users.findByUid(other.account.uid), null);
    assert.notEqual(repos.users.findByUid(root.account.uid), null);
  });
});

describe('HTTP: account edit, lock and self-service email', () => {
  let adminCookie;
  let adminUid;
  let aliceUid;
  let aliceCookie;

  test('admin edits an account: nickname, email and password reset', async () => {
    const admin = await call('POST', '/api/local/session/register', { json: { username: 'admin', nickname: 'Admin', password: PASS } });
    adminCookie = cookieOf(admin);
    adminUid = admin.json.account.uid;
    const alice = await call('POST', '/api/local/session/register', {
      json: { username: 'alice', nickname: 'Alice', email: 'alice@example.com', password: PASS },
    });
    aliceUid = alice.json.account.uid;
    aliceCookie = cookieOf(alice);
    const bob = await call('POST', '/api/local/session/register', {
      json: { username: 'bob', nickname: 'Bob', email: 'bob@example.com', password: PASS },
    });
    assert.equal(bob.status, 201);

    // --- self-service email change ---
    assert.equal((await call('POST', '/api/local/session/email', { json: { email: 'x@example.com' } })).status, 401);
    assert.equal((await call('POST', '/api/local/session/email', { cookie: aliceCookie, json: { email: 'nope' } })).status, 400);
    const taken = await call('POST', '/api/local/session/email', { cookie: aliceCookie, json: { email: 'bob@example.com' } });
    assert.equal(taken.status, 409);
    assert.equal(taken.json.error, 'email taken');
    const changed = await call('POST', '/api/local/session/email', { cookie: aliceCookie, json: { email: 'alice2@example.com' } });
    assert.equal(changed.status, 200);
    assert.deepEqual(changed.json, { ok: true, email: 'alice2@example.com' });
    assert.equal((await call('GET', '/api/local/status', { cookie: aliceCookie })).json.account.email, 'alice2@example.com');
    const cleared = await call('POST', '/api/local/session/email', { cookie: aliceCookie, json: { email: '' } });
    assert.deepEqual(cleared.json, { ok: true, email: null });
    assert.equal((await call('GET', '/api/local/status', { cookie: aliceCookie })).json.account.email, null);
    await call('POST', '/api/local/session/email', { cookie: aliceCookie, json: { email: 'alice2@example.com' } });

    // --- admin edit: username + nickname + email + password reset ---
    assert.equal((await call('POST', '/api/local/admin/accounts/update', { json: { uid: aliceUid, nickname: 'X' } })).status, 401);
    const edited = await call('POST', '/api/local/admin/accounts/update', {
      cookie: adminCookie,
      json: { uid: aliceUid, username: 'alice_x', nickname: 'Alicia', email: 'alicia@example.com', password: NEW_PASS },
    });
    assert.equal(edited.status, 200);
    assert.deepEqual(edited.json, { ok: true });

    // every session of the account is dead and the old password is rejected
    assert.equal((await call('GET', '/api/local/status', { cookie: aliceCookie })).json.account, null);
    assert.equal((await call('POST', '/api/local/session/login', { json: { account: 'alice', password: PASS } })).status, 401);

    // the new username or the new email + new password both work; the old username and the nickname do not
    const byNick = await call('POST', '/api/local/session/login', { json: { account: 'alice_x', password: NEW_PASS } });
    assert.equal(byNick.status, 200);
    assert.equal(byNick.json.account.email, 'alicia@example.com');
    assert.equal(byNick.json.account.username, 'alice_x');
    assert.equal((await call('POST', '/api/local/session/login', { json: { account: 'alice', password: NEW_PASS } })).status, 401);
    assert.equal((await call('POST', '/api/local/session/login', { json: { account: 'Alicia', password: NEW_PASS } })).status, 401);
    const byEmail = await call('POST', '/api/local/session/login', { json: { account: 'alicia@example.com', password: NEW_PASS } });
    assert.equal(byEmail.status, 200);
    aliceCookie = cookieOf(byEmail);

    // --- validation + permissions ---
    const nonAdmin = await call('POST', '/api/local/admin/accounts/update', {
      cookie: aliceCookie, json: { uid: adminUid, nickname: 'Hacked' },
    });
    assert.equal(nonAdmin.status, 403);
    assert.equal((await call('POST', '/api/local/admin/accounts/update', { cookie: adminCookie, json: {} })).status, 400);
    assert.equal((await call('POST', '/api/local/admin/accounts/update', { cookie: adminCookie, json: { uid: 'ghost' } })).status, 404);
    const badEmail = await call('POST', '/api/local/admin/accounts/update', { cookie: adminCookie, json: { uid: aliceUid, email: 'bad' } });
    assert.equal(badEmail.status, 400);
    assert.equal(badEmail.json.error, 'invalid email');
    const badPassword = await call('POST', '/api/local/admin/accounts/update', { cookie: adminCookie, json: { uid: aliceUid, password: 'short' } });
    assert.equal(badPassword.status, 400);
    assert.equal(badPassword.json.error, 'invalid password');
    const takenNick = await call('POST', '/api/local/admin/accounts/update', { cookie: adminCookie, json: { uid: aliceUid, nickname: 'Bob' } });
    assert.equal(takenNick.status, 409);
    assert.equal(takenNick.json.error, 'nickname taken');
    const takenEmail = await call('POST', '/api/local/admin/accounts/update', { cookie: adminCookie, json: { uid: aliceUid, email: 'bob@example.com' } });
    assert.equal(takenEmail.status, 409);
    assert.equal(takenEmail.json.error, 'email taken');
    const takenUsername = await call('POST', '/api/local/admin/accounts/update', { cookie: adminCookie, json: { uid: aliceUid, username: 'BOB' } });
    assert.equal(takenUsername.status, 409);
    assert.equal(takenUsername.json.error, 'username taken');
    const badUsername = await call('POST', '/api/local/admin/accounts/update', { cookie: adminCookie, json: { uid: aliceUid, username: '9x' } });
    assert.equal(badUsername.status, 400);
    assert.equal(badUsername.json.error, 'invalid username');

    // clearing the email from the panel
    const clearedByAdmin = await call('POST', '/api/local/admin/accounts/update', { cookie: adminCookie, json: { uid: aliceUid, email: '' } });
    assert.equal(clearedByAdmin.status, 200);
    const listed = await call('GET', '/api/local/admin/accounts', { cookie: adminCookie });
    const alicia = listed.json.accounts.find((a) => a.uid === aliceUid);
    assert.equal(alicia.username, 'alice_x');
    assert.equal(alicia.nickname, 'Alicia');
    assert.equal(alicia.email, null);
    assert.equal(alicia.lockedAt, null);
  });

  test('admin locks and unlocks an account; self-lock is refused', async () => {
    const carl = await call('POST', '/api/local/session/register', { json: { username: 'carl', nickname: 'Carl', password: PASS } });
    assert.equal(carl.status, 201);
    const carlUid = carl.json.account.uid;
    const carlCookie = cookieOf(carl);

    // admin cannot lock itself (it would kick the current panel session out)
    const selfLock = await call('POST', '/api/local/admin/accounts/lock', { cookie: adminCookie, json: { uid: adminUid, locked: true } });
    assert.equal(selfLock.status, 409);
    assert.equal(selfLock.json.error, 'cannot lock self');

    assert.equal((await call('POST', '/api/local/admin/accounts/lock', { json: { uid: carlUid, locked: true } })).status, 401);
    assert.equal((await call('POST', '/api/local/admin/accounts/lock', { cookie: aliceCookie, json: { uid: carlUid, locked: true } })).status, 403);

    const locked = await call('POST', '/api/local/admin/accounts/lock', { cookie: adminCookie, json: { uid: carlUid, locked: true } });
    assert.equal(locked.status, 200);
    assert.deepEqual(locked.json, { ok: true, locked: true });

    const listed = await call('GET', '/api/local/admin/accounts', { cookie: adminCookie });
    assert.ok(listed.json.accounts.find((a) => a.uid === carlUid).lockedAt);

    // existing session is dead; correct password is refused as locked, wrong password stays uniform 401
    assert.equal((await call('GET', '/api/local/session', { cookie: carlCookie })).json.account, null);
    const blocked = await call('POST', '/api/local/session/login', { json: { account: 'carl', password: PASS } });
    assert.equal(blocked.status, 403);
    assert.equal(blocked.json.error, 'account locked');
    const wrong = await call('POST', '/api/local/session/login', { json: { account: 'carl', password: 'wrong password' } });
    assert.equal(wrong.status, 401);
    assert.equal(wrong.json.error, 'invalid credentials');

    // unknown account → 404
    assert.equal((await call('POST', '/api/local/admin/accounts/lock', { cookie: adminCookie, json: { uid: 'ghost', locked: true } })).status, 404);

    // unlock restores login
    const unlocked = await call('POST', '/api/local/admin/accounts/lock', { cookie: adminCookie, json: { uid: carlUid, locked: false } });
    assert.equal(unlocked.status, 200);
    assert.deepEqual(unlocked.json, { ok: true, locked: false });
    const after = await call('GET', '/api/local/admin/accounts', { cookie: adminCookie });
    assert.equal(after.json.accounts.find((a) => a.uid === carlUid).lockedAt, null);
    const back = await call('POST', '/api/local/session/login', { json: { account: 'carl', password: PASS } });
    assert.equal(back.status, 200);
    assert.equal(back.json.account.nickname, 'Carl');
  });

  test('admin cannot purge its own account; deleting another account still works', async () => {
    const self = await call('POST', '/api/local/admin/accounts/purge', { cookie: adminCookie, json: { uid: adminUid } });
    assert.equal(self.status, 409);
    assert.equal(self.json.error, 'cannot delete self');
    const me = await call('GET', '/api/local/session', { cookie: adminCookie });
    assert.equal(me.json.account.uid, adminUid);

    const dave = await call('POST', '/api/local/session/register', { json: { username: 'dave', nickname: 'Dave', password: PASS } });
    assert.equal(dave.status, 201);
    const daveUid = dave.json.account.uid;
    const daveCookie = cookieOf(dave);

    // a non-admin cannot purge anyone
    assert.equal((await call('POST', '/api/local/admin/accounts/purge', { cookie: daveCookie, json: { uid: adminUid } })).status, 403);

    const purge = await call('POST', '/api/local/admin/accounts/purge', { cookie: adminCookie, json: { uid: daveUid } });
    assert.equal(purge.status, 200);
    assert.deepEqual(purge.json, { ok: true });

    const listed = await call('GET', '/api/local/admin/accounts', { cookie: adminCookie });
    assert.equal(listed.json.accounts.some((a) => a.uid === daveUid), false);
    assert.equal(listed.json.accounts.some((a) => a.uid === adminUid), true);
    assert.equal((await call('GET', '/api/local/session', { cookie: daveCookie })).json.account, null);
  });
});
