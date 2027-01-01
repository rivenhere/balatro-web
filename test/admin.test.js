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
  InMemoryProgressRepository,
  InMemoryUserProgressRepository,
  InMemoryUserRepository,
  InMemoryUserRunRepository,
  InMemoryRunRepository,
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

  test('adminDeleteScore removes account rows by (uid, slot) and guest rows by name', async () => {
    const runs = new InMemoryRunRepository();
    const userRuns = new InMemoryUserRunRepository();
    const progress = new InMemoryProgressRepository();
    const userProgress = new InMemoryUserProgressRepository();

    runs.saveBest({ name: 'GuestPlayer', cid: 'c1', score: 100, ante: 1, dollars: 0, rounds: 1, deck: 'D', win: 0, date: '', slot: 1, profileName: '', updatedAt: NOW });
    userRuns.saveBest({ uid: 'uid-1', slot: 2, score: 500, ante: 3, dollars: 10, rounds: 5, deck: 'D', win: 1, date: '', profileName: 'P2', updatedAt: NOW });
    progress.upsert({ name: 'GuestPlayer', cid: 'c1', payload: '{}', updatedAt: NOW });
    userProgress.put({ uid: 'uid-1', slot: 2, payload: '{}', updatedAt: NOW });

    await adminDeleteScore({ input: { kind: 'runs', source: 'account', uid: 'uid-1', slot: 2 }, runs, progress, userRuns, userProgress });
    await adminDeleteScore({ input: { kind: 'progress', source: 'guest', name: 'GuestPlayer' }, runs, progress, userRuns, userProgress });

    assert.equal(userRuns.listAll().length, 0);
    assert.equal(progress.listAll().length, 0);
    assert.equal(runs.listAll().length, 1); // guest run untouched
    assert.equal(userProgress.listAll().length, 1); // account snapshot untouched

    // guest run removal by name
    await adminDeleteScore({ input: { kind: 'runs', source: 'guest', name: 'GuestPlayer' }, runs, progress, userRuns, userProgress });
    assert.equal(runs.listAll().length, 0);

    // invalid targets are rejected
    await assert.rejects(
      () => adminDeleteScore({ input: { kind: 'bogus', source: 'guest', name: 'x' }, runs, progress, userRuns, userProgress }),
      /invalid/,
    );
    await assert.rejects(
      () => adminDeleteScore({ input: { kind: 'runs', source: 'account', uid: '' }, runs, progress, userRuns, userProgress }),
      /invalid/,
    );
  });
});

// ---------------------------------------------------------------------------
// HTTP surface (real Express app)
// ---------------------------------------------------------------------------

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'balatro-admin-test-'));
const app = createApplication({
  env: {
    BALATRO_DATA_DIR: dataDir,
    BALATRO_LISTEN: '127.0.0.1',
    BALATRO_PORT: '0',
    BALATRO_ADMIN_TOKEN: 'secret-admin-token',
    BALATRO_REG_MODE: 'invite',
  },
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

describe('admin API (BALATRO_ADMIN_TOKEN deployments)', () => {
  const ADMIN = 'secret-admin-token';
  let adminCookie = null;

  test('without a cookie every admin endpoint answers 401', async () => {
    const res = await call('GET', '/api/local/admin/invites');
    assert.equal(res.status, 401);
    assert.deepEqual(res.json, { ok: false, error: 'unauthorized' });
  });

  test('wrong token → 401; right token → cookie; session reports ok', async () => {
    const wrong = await call('POST', '/api/local/admin/session', { json: { token: 'nope' } });
    assert.equal(wrong.status, 401);

    const login = await call('POST', '/api/local/admin/session', { json: { token: ADMIN } });
    assert.equal(login.status, 200);
    const setCookie = login.headers.get('set-cookie');
    assert.match(setCookie, /bl_admin=/);
    assert.match(setCookie, /HttpOnly/);
    adminCookie = setCookie.split(';')[0];

    const session = await call('GET', '/api/local/admin/session', { headers: { Cookie: adminCookie } });
    assert.equal(session.status, 200);
    assert.deepEqual(session.json, { ok: true });
  });

  test('invites: issue, list, and consume at register', async () => {
    const issued = await call('POST', '/api/local/admin/invites', { headers: { Cookie: adminCookie } });
    assert.equal(issued.status, 200);
    assert.match(issued.json.code, /^INV-/);

    const listed = await call('GET', '/api/local/admin/invites', { headers: { Cookie: adminCookie } });
    assert.equal(listed.status, 200);
    assert.equal(listed.json.invites.length, 1);
    assert.equal(listed.json.invites[0].code, issued.json.code);
    assert.equal(listed.json.invites[0].usedBy, null);

    // invite mode: registration without an invite fails, with the fresh code succeeds
    const noInvite = await call('POST', '/api/local/session/register', { json: { nickname: 'Alice' } });
    assert.equal(noInvite.status, 400);
    const ok = await call('POST', '/api/local/session/register', {
      json: { nickname: 'Alice', invite: issued.json.code },
    });
    assert.equal(ok.status, 201);

    const after = await call('GET', '/api/local/admin/invites', { headers: { Cookie: adminCookie } });
    assert.equal(after.json.invites[0].usedBy !== null, true);
    // one-time: reuse fails
    const reuse = await call('POST', '/api/local/session/register', {
      json: { nickname: 'Bob', invite: issued.json.code },
    });
    assert.equal(reuse.status, 400);
  });

  test('accounts: list, cancel a pending deletion, purge immediately', async () => {
    // invite mode → the invite code was consumed by Alice in the previous test; issue a fresh one
    const invite = await call('POST', '/api/local/admin/invites', { headers: { Cookie: adminCookie } });
    const register = await call('POST', '/api/local/session/register', {
      json: { nickname: 'Doomed', invite: invite.json.code },
    });
    assert.equal(register.status, 201);
    const uid = register.json.account.uid;
    const playerCookie = register.headers.get('set-cookie').split(';')[0];

    // request deletion → shows up in the admin list with a purge date
    await call('POST', '/api/local/session/delete', { headers: { Cookie: playerCookie } });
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
    const session = await call('GET', '/api/local/session', { headers: { Cookie: playerCookie } });
    assert.deepEqual(session.json, { ok: true, account: null });
  });

  test('scores: submit, list both boards, delete a guest run', async () => {
    const submit = await call('POST', '/api/local/leaderboard', {
      json: {
        name: 'CheekyGuest999', score: 900, ante: 2, dollars: 5, rounds: 4,
        deck: 'BlueDeck', win: false, date: '2026-12-30T11:00:00Z', slot: 1,
        profile_name: 'P1', all_unlocked: false, cid: 'bal-0042',
      },
    });
    assert.equal(submit.status, 200);

    const scores = await call('GET', '/api/local/admin/scores', { headers: { Cookie: adminCookie } });
    assert.equal(scores.status, 200);
    assert.equal(scores.json.runs.guests.some((r) => r.name === 'CheekyGuest999'), true);

    const del = await call('POST', '/api/local/admin/scores/delete', {
      headers: { Cookie: adminCookie }, json: { kind: 'runs', source: 'guest', name: 'CheekyGuest999' },
    });
    assert.equal(del.status, 200);
    const after = await call('GET', '/api/local/leaderboard');
    assert.equal(after.json.top.some((p) => p.name === 'CheekyGuest999'), false);
  });

  test('logout clears the admin cookie (stateless server side: the presented hash stays valid, clients drop it)', async () => {
    const logout = await call('DELETE', '/api/local/admin/session', { headers: { Cookie: adminCookie } });
    assert.equal(logout.status, 200);
    assert.match(logout.headers.get('set-cookie') || '', /Max-Age=0/);
    // without the cookie the panel is locked again
    const session = await call('GET', '/api/local/admin/session');
    assert.deepEqual(session.json, { ok: false });
  });
});

describe('admin API stays 404 without BALATRO_ADMIN_TOKEN', () => {
  test('all admin endpoints answer 404 when the token is unset', async () => {
    const dataDir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'balatro-adminoff-test-'));
    const app2 = createApplication({
      env: { BALATRO_DATA_DIR: dataDir2, BALATRO_LISTEN: '127.0.0.1', BALATRO_PORT: '0' },
    });
    const { port: port2 } = await app2.server.start();
    try {
      const res = await fetch(`http://127.0.0.1:${port2}/api/local/admin/session`);
      assert.equal(res.status, 404);
      const res2 = await fetch(`http://127.0.0.1:${port2}/api/local/admin/invites`);
      assert.equal(res2.status, 404);
    } finally {
      await app2.close();
      fs.rmSync(dataDir2, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
  });
});
