import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, test } from 'bun:test';

import { createApplication } from '../src/main.js';
import { register } from '../src/application/use-cases/register.js';
import { login } from '../src/application/use-cases/login.js';
import { requestPasswordReset } from '../src/application/use-cases/request-password-reset.js';
import { resetPassword, normalizeResetCode } from '../src/application/use-cases/reset-password.js';
import {
  FixedClock,
  InMemoryIdentity,
  InMemoryInviteRepository,
  InMemoryMailer,
  InMemoryPasswordResetRepository,
  InMemorySessionRepository,
  InMemoryUserRepository,
} from './helpers/fakes.js';

const NOW = '2026-12-30T10:00:00Z';
const LATER = '2026-12-30T10:20:00Z';

function makeUseCases(now = NOW) {
  const users = new InMemoryUserRepository();
  const sessions = new InMemorySessionRepository();
  const invites = new InMemoryInviteRepository();
  const identity = new InMemoryIdentity();
  const mailer = new InMemoryMailer();
  const resets = new InMemoryPasswordResetRepository();
  const clock = new FixedClock(now);
  return { users, sessions, invites, identity, mailer, resets, clock };
}

async function makeAccount(ctx, { username = 'alice', nickname = 'Alice', email = 'alice@example.com', password = 'old-password-123' } = {}) {
  await register({
    input: { username, nickname, email, password },
    now: ctx.clock.nowIso(),
    users: ctx.users,
    sessions: ctx.sessions,
    invites: ctx.invites,
    identity: ctx.identity,
    regMode: 'open',
  });
}

function codeFromMail(mailer) {
  const last = mailer.sent[mailer.sent.length - 1].text;
  const match = /code is:\s*([A-Z0-9-]{8,15})/.exec(last);
  assert.ok(match, 'mail contains a reset code');
  return match[1];
}

describe('email password reset use cases', () => {
  test('SMTP must be configured; unknown emails stay silent and never leak existence', async () => {
    const ctx = makeUseCases();
    await makeAccount(ctx);
    await assert.rejects(
      () => requestPasswordReset({ input: { email: 'alice@example.com' }, now: NOW, ...ctx }),
      /smtp not configured/,
    );
    ctx.mailer.configured = true;
    assert.deepEqual(
      await requestPasswordReset({ input: { email: 'nobody@example.com' }, now: NOW, ...ctx }),
      { ok: true },
    );
    assert.equal(ctx.mailer.sent.length, 0);
    assert.equal(ctx.resets.codes.size, 0);
    assert.deepEqual(
      await requestPasswordReset({ input: { email: 'ALICE@example.com' }, now: NOW, ...ctx }),
      { ok: true },
    );
    assert.equal(ctx.mailer.sent.length, 1);
    assert.equal(ctx.mailer.sent[0].to, 'alice@example.com');
    // Only the hash is persisted, never the code itself
    const code = codeFromMail(ctx.mailer);
    assert.equal(ctx.resets.findByUid(ctx.users.findByEmail('alice@example.com').uid).codeHash, ctx.identity.hashToken(normalizeResetCode(code)));
  });

  test('redeeming a code sets the new password, drops every session and burns the code', async () => {
    const ctx = makeUseCases();
    await makeAccount(ctx);
    ctx.mailer.configured = true;
    await requestPasswordReset({ input: { email: 'alice@example.com' }, now: NOW, ...ctx });
    const session = await login({ input: { account: 'alice', password: 'old-password-123' }, now: NOW, ...ctx });
    const code = codeFromMail(ctx.mailer);

    // Typed with spaces and mixed case
    const typed = code.replace(/-/g, ' ').toLowerCase();
    assert.equal(normalizeResetCode(typed), code);
    assert.equal(normalizeResetCode('o0i1l'), '00111');
    assert.deepEqual(
      await resetPassword({ input: { email: 'alice@example.com', code: typed, password: 'new-password-456' }, now: NOW, ...ctx }),
      { ok: true },
    );
    assert.equal(ctx.users.findByEmail('alice@example.com').passHash, 'hash(new-password-456)');
    assert.equal(ctx.sessions.findByTokenHash(ctx.identity.hashToken(session.token)), null);
    assert.equal(ctx.resets.codes.size, 0);

    await assert.rejects(
      () => resetPassword({ input: { email: 'alice@example.com', code, password: 'another-password' }, now: NOW, ...ctx }),
      /invalid reset code/,
    );
    await assert.rejects(
      () => login({ input: { account: 'alice', password: 'old-password-123' }, now: NOW, ...ctx }),
      /invalid credentials/,
    );
    const again = await login({ input: { account: 'alice', password: 'new-password-456' }, now: NOW, ...ctx });
    assert.ok(again.account);
  });

  test('wrong codes are rate-limited, expired codes rejected, cross-account codes rejected', async () => {
    const ctx = makeUseCases();
    await makeAccount(ctx, { username: 'alice', nickname: 'Alice', email: 'alice@example.com' });
    await makeAccount(ctx, { username: 'bob', nickname: 'Bob', email: 'bob@example.com' });
    ctx.mailer.configured = true;
    await requestPasswordReset({ input: { email: 'alice@example.com' }, now: NOW, ...ctx });
    const code = codeFromMail(ctx.mailer);

    await assert.rejects(
      () => resetPassword({ input: { email: 'bob@example.com', code, password: 'new-password-456' }, now: NOW, ...ctx }),
      /invalid reset code/,
    );
    for (let i = 0; i < 5; i += 1) {
      await assert.rejects(
        () => resetPassword({ input: { email: 'alice@example.com', code: 'RSTC999999', password: 'new-password-456' }, now: NOW, ...ctx }),
        /invalid reset code/,
      );
    }
    // Code is now burned after 5 failed attempts
    await assert.rejects(
      () => resetPassword({ input: { email: 'alice@example.com', code, password: 'new-password-456' }, now: NOW, ...ctx }),
      /invalid reset code/,
    );

    await requestPasswordReset({ input: { email: 'alice@example.com' }, now: NOW, ...ctx });
    const fresh = codeFromMail(ctx.mailer);
    await assert.rejects(
      () => resetPassword({ input: { email: 'alice@example.com', code: fresh, password: 'new-password-456' }, now: LATER, ...ctx }),
      /invalid reset code/,
    );
  });

  test('mail delivery failure cleans up the issued code', async () => {
    const ctx = makeUseCases();
    await makeAccount(ctx);
    ctx.mailer.configured = true;
    ctx.mailer.send = async () => { throw new Error('smtp down'); };
    await assert.rejects(
      () => requestPasswordReset({ input: { email: 'alice@example.com' }, now: NOW, ...ctx }),
      /mail delivery failed/,
    );
    assert.equal(ctx.resets.codes.size, 0);
  });
});

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'balatro-reset-http-'));
const mailer = new InMemoryMailer();
const app = createApplication({
  argv: ['--data-dir', dataDir, '--host', '127.0.0.1', '--port', '0'],
  mailer,
});
const { port } = await app.server.start();
const base = `http://127.0.0.1:${port}`;

afterAll(async () => {
  await app.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

describe('HTTP /api/local/password/*', () => {
  async function call(method, pathname, json) {
    const res = await fetch(base + pathname, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(json),
    });
    return { status: res.status, json: await res.json().catch(() => null) };
  }

  test('forgot is refused without SMTP, then works end to end once configured', async () => {
    const before = await call('POST', '/api/local/password/forgot', { email: 'http@example.com' });
    assert.equal(before.status, 400);
    assert.equal(before.json.error, 'smtp not configured');

    mailer.configured = true;
    const status = await fetch(base + '/api/local/status').then((r) => r.json());
    assert.equal(status.smtp_configured, true);

    const reg = await call('POST', '/api/local/session/register', {
      username: 'httpuser', nickname: 'Http User', email: 'http@example.com', password: 'initial-password',
    });
    assert.equal(reg.status, 201);

    const forgot = await call('POST', '/api/local/password/forgot', { email: 'http@example.com' });
    assert.equal(forgot.status, 200);
    const code = codeFromMail(mailer);

    const bad = await call('POST', '/api/local/password/reset', { email: 'http@example.com', code: 'RSTC000000', password: 'reset-password-1' });
    assert.equal(bad.status, 400);

    const good = await call('POST', '/api/local/password/reset', { email: 'http@example.com', code, password: 'reset-password-1' });
    assert.equal(good.status, 200, JSON.stringify(good.json));
    assert.deepEqual(good.json, { ok: true });

    const oldLogin = await call('POST', '/api/local/session/login', { account: 'httpuser', password: 'initial-password' });
    assert.equal(oldLogin.status, 401);
    const newLogin = await call('POST', '/api/local/session/login', { account: 'httpuser', password: 'reset-password-1' });
    assert.equal(newLogin.status, 200);
  });

  test('expired or invalid reset requests are validated', async () => {
    const invalid = await call('POST', '/api/local/password/forgot', { email: 'not-an-email' });
    assert.equal(invalid.status, 400);
    const short = await call('POST', '/api/local/password/reset', { email: 'http@example.com', code: '123', password: 'reset-password-1' });
    assert.equal(short.status, 400);
  });
});
