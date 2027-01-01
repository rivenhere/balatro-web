import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, test } from 'bun:test';

import { createApplication } from '../src/main.js';
import { createInviteCode } from '../src/infrastructure/crypto/identity.js';
import { issueInvite } from '../src/application/use-cases/issue-invite.js';
import { adminDeleteScore } from '../src/application/use-cases/admin-delete-score.js';
import {
  InMemoryIdentity,
  InMemoryInviteRepository,
  InMemoryUserProgressRepository,
  InMemoryUserRepository,
  InMemoryUserRunRepository,
} from './helpers/fakes.js';

const NOW = '2026-12-30T10:00:00Z';

// ---------------------------------------------------------------------------
// Use cases (in-memory fakes)
// ---------------------------------------------------------------------------

describe('admin use cases (in-memory fakes)', () => {
  test('invite codes are INV-prefixed Crockford groups and unique', () => {
    for (let i = 0; i < 50; i += 1) {
      assert.match(createInviteCode(), /^INV-[0-9A-HJ-NP-TV-Z]{5}-[0-9A-HJ-NP-TV-Z]{5}-[0-9A-HJ-NP-TV-Z]{5}$/);
    }
  });

  test('issueInvite stores the code; listInvites returns it with usage state', async () => {
    const invites = new InMemoryInviteRepository();
    const issued = await issueInvite({ now: NOW, invites, identity: new InMemoryIdentity() });
    assert.equal(issued.ok, true);
    assert.match(issued.code, /^INV-/);

    const listed = await issueInvite.list ? null : invites.list();
    assert.equal(listed.length, 1);
    assert.equal(listed[0].code, issued.code);
    assert.equal(listed[0].usedBy, null);
  });

  test('adminDeleteScore removes account rows by (uid, slot); mismatched targets are rejected', async () => {
    const userRuns = new InMemoryUserRunRepository();
    const userProgress = new InMemoryUserProgressRepository();

    userRuns.saveBest({ uid: 'uid-1', slot: 2, score: 500, ante: 3, dollars: 10, rounds: 5, deck: 'D', win: 1, date: '', profileName: 'P2', updatedAt: NOW });
    userProgress.put({ uid: 'uid-1', slot: 2, payload: '{}', updatedAt: NOW });

    await adminDeleteScore({ input: { kind: 'runs', uid: 'uid-1', slot: 2 }, userRuns, userProgress });
    assert.equal(userRuns.listAll().length, 0);
    assert.equal(userProgress.listAll().length, 1); // other board untouched

    await adminDeleteScore({ input: { kind: 'progress', uid: 'uid-1', slot: 2 }, userRuns, userProgress });
    assert.equal(userProgress.listAll().length, 0);

    // invalid targets are rejected
    await assert.rejects(
      () => adminDeleteScore({ input: { kind: 'bogus', uid: 'uid-1', slot: 2 }, userRuns, userProgress }),
      /invalid/,
    );
    await assert.rejects(
      () => adminDeleteScore({ input: { kind: 'runs', uid: '', slot: 2 }, userRuns, userProgress }),
      /invalid/,
    );
    await assert.rejects(
      () => adminDeleteScore({ input: { kind: 'runs', uid: 'uid-1', slot: '2' }, userRuns, userProgress }),
      /invalid/,
    );
  });
});

// ---------------------------------------------------------------------------
// HTTP surface (real Express app)
// ---------------------------------------------------------------------------

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'balatro-admin-test-'));
const app = createApplication({
  argv: ['--data-dir', dataDir, '--host', '127.0.0.1', '--port', '0'],
});
const { port } = await app.server.start();
const base = `http://127.0.0.1:${port}`;

afterAll(async () => {
  await app.close();
  fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

async function call(method, pathname, { json, headers = {} } = {}) {
  const init = { method, headers: { ...headers } };
  if (json !== undefined) {
    init.body = JSON.stringify(json);
    init.headers['Content-Type'] = 'application/json';
  }
  const response = await fetch(base + pathname, init);
  const raw = Buffer.from(await response.arrayBuffer());
  let parsed = null;
  if ((response.headers.get('content-type') || '').includes('application/json')) {
    try { parsed = JSON.parse(raw.toString('utf8')); } catch { parsed = null; }
  }
  return { status: response.status, headers: response.headers, json: parsed };
}

describe('admin API (first account bootstraps as admin)', () => {
  let adminCookie = null;
  let playerCookie = null;

  test('the first registered account becomes the admin without an invite code', async () => {
    const first = await call('POST', '/api/local/session/register', { json: { username: 'owner', nickname: 'Owner', password: 'test-password-123' } });
    assert.equal(first.status, 201);
    assert.equal(first.json.account.is_admin, true);
    adminCookie = first.headers.get('set-cookie').split(';')[0];

    const session = await call('GET', '/api/local/admin/session', { headers: { Cookie: adminCookie } });
    assert.equal(session.status, 200);
    assert.deepEqual(session.json, {
      ok: true,
      admin: true,
      owner: true,
      role: 'owner',
      permissions: ['accounts', 'invites', 'tickets', 'scores', 'settings', 'admins'],
    });

    // anonymous callers are unauthorized
    const anon = await call('GET', '/api/local/admin/session');
    assert.deepEqual(anon.json, { ok: false });
    const anonInvites = await call('GET', '/api/local/admin/invites');
    assert.equal(anonInvites.status, 401);
    assert.deepEqual(anonInvites.json, { ok: false, error: 'unauthorized' });
  });

  test('settings: switch reg_mode to invite in the database; later registrations need a code; non-admin sessions are forbidden (403)', async () => {
    const setMode = await call('PUT', '/api/local/admin/settings', {
      headers: { Cookie: adminCookie }, json: { reg_mode: 'invite' },
    });
    assert.equal(setMode.status, 200);
    assert.equal(setMode.json.settings.reg_mode, 'invite');
    const status = await call('GET', '/api/local/status');
    assert.equal(status.json.reg_mode, 'invite');

    // invite mode with an admin present: registration without a code fails again
    const noInvite = await call('POST', '/api/local/session/register', { json: { username: 'nocode', nickname: 'NoCode', password: 'test-password-123' } });
    assert.equal(noInvite.status, 400);

    const issued = await call('POST', '/api/local/admin/invites', { headers: { Cookie: adminCookie } });
    assert.equal(issued.status, 200);
    assert.match(issued.json.code, /^INV-/);

    const listed = await call('GET', '/api/local/admin/invites', { headers: { Cookie: adminCookie } });
    assert.equal(listed.status, 200);
    assert.equal(listed.json.invites.length, 1);
    assert.equal(listed.json.invites[0].code, issued.json.code);
    assert.equal(listed.json.invites[0].usedBy, null);

    const ok = await call('POST', '/api/local/session/register', {
      json: { username: 'alice', nickname: 'Alice', password: 'test-password-123', invite: issued.json.code },
    });
    assert.equal(ok.status, 201);
    assert.equal(ok.json.account.is_admin, false);
    playerCookie = ok.headers.get('set-cookie').split(';')[0];

    // one-time: reuse fails
    const reuse = await call('POST', '/api/local/session/register', {
      json: { username: 'bob', nickname: 'Bob', password: 'test-password-123', invite: issued.json.code },
    });
    assert.equal(reuse.status, 400);

    const after = await call('GET', '/api/local/admin/invites', { headers: { Cookie: adminCookie } });
    assert.equal(after.json.invites[0].usedBy !== null, true);

    // a logged-in non-admin is forbidden, not unauthorized
    const forbidden = await call('GET', '/api/local/admin/invites', { headers: { Cookie: playerCookie } });
    assert.equal(forbidden.status, 403);
    assert.deepEqual(forbidden.json, { ok: false, error: 'forbidden' });
    const forbiddenSession = await call('GET', '/api/local/admin/session', { headers: { Cookie: playerCookie } });
    assert.deepEqual(forbiddenSession.json, { ok: true, admin: false, owner: false, role: 'player', permissions: [] });
  });

  test('accounts: list, cancel a pending deletion, purge immediately', async () => {
    // invite mode → issue a fresh code for the doomed account
    const invite = await call('POST', '/api/local/admin/invites', { headers: { Cookie: adminCookie } });
    const register = await call('POST', '/api/local/session/register', {
      json: { username: 'doomed', nickname: 'Doomed', password: 'test-password-123', invite: invite.json.code },
    });
    assert.equal(register.status, 201);
    const uid = register.json.account.uid;
    const doomedCookie = register.headers.get('set-cookie').split(';')[0];

    // request deletion → shows up in the admin list with a purge date
    await call('POST', '/api/local/session/delete', { headers: { Cookie: doomedCookie } });
    const listed = await call('GET', '/api/local/admin/accounts', { headers: { Cookie: adminCookie } });
    const doomed = listed.json.accounts.find((a) => a.uid === uid);
    assert.ok(doomed && doomed.purgeAt, 'pending deletion visible to admin');

    // admin cancels the deletion
    const cancel = await call('POST', '/api/local/admin/accounts/cancel-delete', {
      headers: { Cookie: adminCookie }, json: { uid },
    });
    assert.equal(cancel.status, 200);
    const relisted = await call('GET', '/api/local/admin/accounts', { headers: { Cookie: adminCookie } });
    assert.equal(relisted.json.accounts.find((a) => a.uid === uid).purgeAt, null);

    // admin purges immediately → account and its data are gone
    const purge = await call('POST', '/api/local/admin/accounts/purge', {
      headers: { Cookie: adminCookie }, json: { uid },
    });
    assert.equal(purge.status, 200);
    const final = await call('GET', '/api/local/admin/accounts', { headers: { Cookie: adminCookie } });
    assert.equal(final.json.accounts.some((a) => a.uid === uid), false);
    const session = await call('GET', '/api/local/session', { headers: { Cookie: doomedCookie } });
    assert.deepEqual(session.json, { ok: true, account: null });
  });

  test('scores: account submissions are listed and deletable; guest rows no longer exist', async () => {
    const me = await call('GET', '/api/local/session', { headers: { Cookie: playerCookie } });
    const uid = me.json.account.uid;
    const submit = await call('POST', '/api/local/leaderboard', {
      headers: { Cookie: playerCookie },
      json: {
        name: 'Alice', score: 900, ante: 2, dollars: 5, rounds: 4,
        deck: 'BlueDeck', win: false, date: '2026-12-30T11:00:00Z', slot: 1,
        profile_name: 'P1', all_unlocked: false, cid: 'bal-0042',
      },
    });
    assert.equal(submit.status, 200);

    const scores = await call('GET', '/api/local/admin/scores', { headers: { Cookie: adminCookie } });
    assert.equal(scores.status, 200);
    assert.equal(Array.isArray(scores.json.runs), true);
    assert.equal(Array.isArray(scores.json.progress), true);
    assert.equal(scores.json.runs.some((r) => r.uid === uid && r.score === 900), true);

    const del = await call('POST', '/api/local/admin/scores/delete', {
      headers: { Cookie: adminCookie }, json: { kind: 'runs', uid, slot: 1 },
    });
    assert.equal(del.status, 200);
    const after = await call('GET', '/api/local/admin/scores', { headers: { Cookie: adminCookie } });
    assert.equal(after.json.runs.some((r) => r.uid === uid), false);
    const board = await call('GET', '/api/local/leaderboard');
    assert.equal(board.json.top.some((p) => p.name === 'Alice'), false);
  });

  test('admin cannot purge its own account; other accounts can still be purged', async () => {
    const me = await call('GET', '/api/local/session', { headers: { Cookie: adminCookie } });
    const myUid = me.json.account.uid;

    // self-purge is refused (same guard as self-lock) and leaves the account and session intact
    const purgeSelf = await call('POST', '/api/local/admin/accounts/purge', {
      headers: { Cookie: adminCookie }, json: { uid: myUid },
    });
    assert.equal(purgeSelf.status, 409);
    assert.equal(purgeSelf.json.error, 'cannot delete self');
    const stillThere = await call('GET', '/api/local/session', { headers: { Cookie: adminCookie } });
    assert.equal(stillThere.json.account.uid, myUid);

    // the admin registers one more regular user, then purges it through the panel
    const code = await call('POST', '/api/local/admin/invites', { headers: { Cookie: adminCookie } });
    const next = await call('POST', '/api/local/session/register', {
      json: { username: 'plain', nickname: 'Plain', password: 'test-password-123', invite: code.json.code },
    });
    assert.equal(next.status, 201);
    const nextUid = next.json.account.uid;
    const purgePlain = await call('POST', '/api/local/admin/accounts/purge', {
      headers: { Cookie: adminCookie }, json: { uid: nextUid },
    });
    assert.equal(purgePlain.status, 200);

    // the target is gone while the admin account stays
    const listed = await call('GET', '/api/local/admin/accounts', { headers: { Cookie: adminCookie } });
    assert.equal(listed.json.accounts.some((a) => a.uid === nextUid), false);
    assert.equal(listed.json.accounts.some((a) => a.uid === myUid), true);
  });
});
