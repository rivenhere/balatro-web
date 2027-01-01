import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'bun:test';

import { UnauthorizedError, ValidationError, ConflictError, NotFoundError } from '../src/domain/errors.js';
import {
  generateRecoveryCode,
  isValidRecoveryCode,
  normalizeRecoveryCode,
  recoveryCodeHash,
} from '../src/domain/recovery-code.js';
import { decryptSeed, encryptSeed, generateIdentity, publicKeyOf } from '../src/infrastructure/crypto/identity.js';
import { register } from '../src/application/use-cases/register.js';
import { login } from '../src/application/use-cases/login.js';
import { getSession } from '../src/application/use-cases/get-session.js';
import { logout } from '../src/application/use-cases/logout.js';
import { regenerateRecoveryCode } from '../src/application/use-cases/regenerate-recovery-code.js';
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

describe('recovery codes (domain rules)', () => {
  test('generated codes are 20 Crockford chars formatted BAL-XXXXX-XXXXX-XXXXX-XXXXX', () => {
    for (let i = 0; i < 50; i += 1) {
      const code = generateRecoveryCode();
      assert.match(code, /^BAL-[0-9A-HJ-NP-TV-Z]{5}-[0-9A-HJ-NP-TV-Z]{5}-[0-9A-HJ-NP-TV-Z]{5}-[0-9A-HJ-NP-TV-Z]{5}$/);
      assert.equal(isValidRecoveryCode(code), true);
    }
  });

  test('normalization maps confusable characters and strips separators', () => {
    assert.equal(normalizeRecoveryCode('BAL-ABCDE-FGHJK-MNPQR-STVWX'), 'BALABCDEFGHJKMNPQRSTVWX');
    // Lowercase input, dashes, and confusable characters in the body (I/L -> 1, O -> 0)
    assert.equal(normalizeRecoveryCode('bal-abcie-fghjk-mnpqr-stvwx'), 'BALABC1EFGHJKMNPQRSTVWX');
    assert.equal(normalizeRecoveryCode('BAL-ABCDE-FGHJK-MNP0R-STVWX'), 'BALABCDEFGHJKMNP0RSTVWX');
    // A missing BAL prefix is restored, so pasted fragments still match the stored hash
    assert.equal(normalizeRecoveryCode('ABCDE-FGHJK-MNPQR-STVWX'), 'BALABCDEFGHJKMNPQRSTVWX');
    assert.equal(isValidRecoveryCode('BAL-ABCDE-FGHJK-MNPQR-STVWX'), true);
    assert.equal(isValidRecoveryCode('BAL-ABCDE-FGHJK-MNPQR-STVW'), false);
    assert.equal(isValidRecoveryCode('BAL-ABCDE-FGHJK-MNPQR-STVWU'), false); // U is not in the alphabet
    assert.equal(isValidRecoveryCode('ABCDE-FGHJK-MNPQR-STVWX'), true); // prefix optional on input
  });

  test('the hash verifier depends on both the code and the uid', () => {
    const code = 'BAL-ABCDE-FGHJK-MNPQR-STVWX';
    assert.equal(recoveryCodeHash(code, 'u1'), recoveryCodeHash('bal-abcde-fghjk-mnpqr-stvwx', 'u1'));
    assert.notEqual(recoveryCodeHash(code, 'u1'), recoveryCodeHash(code, 'u2'));
  });
});

describe('identity crypto (node:crypto adapter)', () => {
  test('seed round-trips through the recovery code; wrong codes fail', () => {
    const { seed, publicKey } = generateIdentity();
    assert.equal(publicKey.equals(publicKeyOf(seed)), true);

    const sealed = encryptSeed(seed, 'BAL-ABCDE-FGHJK-MNPQR-STVWX');
    const restored = decryptSeed(sealed, 'BAL-ABCDE-FGHJK-MNPQR-STVWX');
    assert.equal(seed.equals(restored), true);

    assert.throws(() => decryptSeed(sealed, 'BAL-XXXXX-FGHJK-MNPQR-STVWX'), /identity decryption failed/);
    // Tampered ciphertext fails the GCM tag check
    const tampered = { ...sealed, dataHex: sealed.dataHex.slice(0, -2) + (sealed.dataHex.endsWith('00') ? '11' : '00') };
    assert.throws(() => decryptSeed(tampered, 'BAL-ABCDE-FGHJK-MNPQR-STVWX'), /identity decryption failed/);
    // The stored material never contains the plaintext seed
    assert.equal(sealed.dataHex.includes(seed.toString('hex')), false);
  });

  test('public keys derived from the same seed are identical', () => {
    const { seed } = generateIdentity();
    assert.equal(publicKeyOf(seed).equals(publicKeyOf(Buffer.from(seed))), true);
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

  test('register creates the account, returns the code once and opens a session', async () => {
    const result = await doRegister({ nickname: 'Alice', email: 'a@b.co' });
    assert.equal(result.ok, true);
    assert.equal(isValidRecoveryCode(result.recoveryCode), true);
    assert.deepEqual(result.account, { uid: result.account.uid, nickname: 'Alice', email: 'a@b.co', isAdmin: true });
    const user = users.findByUid(result.account.uid);
    assert.equal(user.pubkey.length, 32);
    assert.equal(user.recoveryHash, recoveryCodeHash(result.recoveryCode, user.uid));
    assert.notEqual(user.privkeyEnc.dataHex.includes(result.recoveryCode), true);
    // Session works
    const me = await getSession({ sessionToken: result.token, users, sessions, identity, now: NOW });
    assert.equal(me.nickname, 'Alice');
  });

  test('register rejects duplicate nicknames (case-insensitive) and invalid emails', async () => {
    await doRegister({ nickname: 'Alice' });
    await assert.rejects(() => doRegister({ nickname: 'alice' }), ConflictError);
    await assert.rejects(() => doRegister({ nickname: 'Bob', email: 'not-an-email' }), ValidationError);
    await assert.rejects(() => doRegister({ nickname: '' }), ValidationError);
    await assert.rejects(() => doRegister({ nickname: 'Evil<nick' }), ValidationError);
  });

  test('REG_MODE=invite requires a fresh one-time invite code (the bootstrap admin is exempt)', async () => {
    // no admin exists yet → the first registration becomes the admin with no invite required
    const bootstrap = await register({ input: { nickname: 'Owner' }, now: NOW, users, sessions, invites, identity, regMode: 'invite' });
    assert.equal(bootstrap.account.isAdmin, true);

    invites.create('INVITE-1', NOW);
    await assert.rejects(
      () => register({ input: { nickname: 'Alice' }, now: NOW, users, sessions, invites, identity, regMode: 'invite' }),
      (error) => error instanceof ValidationError && error.message === 'invite required',
    );
    await assert.rejects(
      () => register({ input: { nickname: 'Alice', invite: 'NO-SUCH-CODE' }, now: NOW, users, sessions, invites, identity, regMode: 'invite' }),
      (error) => error instanceof ValidationError && error.message === 'invalid invite',
    );
    const ok = await register({ input: { nickname: 'Alice', invite: 'INVITE-1' }, now: NOW, users, sessions, invites, identity, regMode: 'invite' });
    assert.equal(ok.ok, true);
    assert.equal(ok.account.isAdmin, false);
    // The code is one-time: a second registration with it fails
    await assert.rejects(
      () => register({ input: { nickname: 'Bob', invite: 'INVITE-1' }, now: NOW, users, sessions, invites, identity, regMode: 'invite' }),
      (error) => error instanceof ValidationError && error.message === 'invalid invite',
    );
  });

  test('login by nickname or uid; wrong codes are uniform failures', async () => {
    const reg = await doRegister({ nickname: 'Alice' });
    const ok = await login({ input: { nickname: 'Alice', recovery_code: reg.recoveryCode }, now: NOW, users, sessions, identity });
    assert.equal(ok.ok, true);
    assert.equal(ok.deletionCancelled, false);
    const byUid = await login({ input: { uid: ok.account.uid, recovery_code: reg.recoveryCode }, now: NOW, users, sessions, identity });
    assert.equal(byUid.account.uid, ok.account.uid);
    // Confusable input normalizes: l -> 1, o -> 0
    const sloppy = reg.recoveryCode.replace(/0/g, 'O').replace(/1/g, 'L');
    const forgiving = await login({ input: { nickname: 'Alice', recovery_code: sloppy }, now: NOW, users, sessions, identity });
    assert.equal(forgiving.ok, true);
    await assert.rejects(
      () => login({ input: { nickname: 'Alice', recovery_code: 'BAL-XXXXX-XXXXX-XXXXX-XXXXX' }, now: NOW, users, sessions, identity }),
      UnauthorizedError,
    );
    await assert.rejects(
      () => login({ input: { nickname: 'Ghost', recovery_code: 'BAL-ABCDE-FGHJK-MNPQR-STVWX' }, now: NOW, users, sessions, identity }),
      UnauthorizedError,
    );
    await assert.rejects(
      () => login({ input: { nickname: 'Alice', recovery_code: 'short' }, now: NOW, users, sessions, identity }),
      ValidationError,
    );
  });

  test('logout removes only the caller session', async () => {
    const reg = await doRegister({ nickname: 'Alice' });
    await logout({ sessionToken: reg.token, sessions, identity });
    const me = await getSession({ sessionToken: reg.token, users, sessions, identity, now: NOW });
    assert.equal(me, null);
    await assert.rejects(() => logout({ sessionToken: reg.token, sessions, identity }), UnauthorizedError);
    assert.deepEqual(await logout({ sessionToken: null, sessions, identity }), { ok: true });
  });

  test('recovery code regeneration invalidates the old code', async () => {
    const reg = await doRegister({ nickname: 'Alice' });
    await assert.rejects(
      () => regenerateRecoveryCode({ uid: reg.account.uid, input: { old_code: 'BAL-XXXXX-XXXXX-XXXXX-XXXXX' }, now: NOW, users, identity }),
      UnauthorizedError,
    );
    const next = await regenerateRecoveryCode({ uid: reg.account.uid, input: { old_code: reg.recoveryCode }, now: NOW, users, identity });
    assert.equal(isValidRecoveryCode(next.recoveryCode), true);
    assert.notEqual(next.recoveryCode, reg.recoveryCode);
    await assert.rejects(
      () => login({ input: { nickname: 'Alice', recovery_code: reg.recoveryCode }, now: NOW, users, sessions, identity }),
      UnauthorizedError,
    );
    const ok = await login({ input: { nickname: 'Alice', recovery_code: next.recoveryCode }, now: NOW, users, sessions, identity });
    assert.equal(ok.ok, true);
  });

  test('deletion grace period: schedule, cancel by login, purge when due', async () => {
    const reg = await doRegister({ nickname: 'Alice' });
    const deletion = await requestAccountDeletion({ uid: reg.account.uid, now: NOW, users, sessions, graceDays: 7 });
    assert.equal(deletion.purgeAt, new Date(Date.parse(NOW) + 7 * DAY_MS).toISOString());
    // Logging out immediately: sessions are dropped, session resolution returns null
    assert.equal(await getSession({ sessionToken: reg.token, users, sessions, identity, now: NOW }), null);
    // Purge before the deadline does nothing
    assert.deepEqual(await purgeExpiredAccounts({ now: NOW, users }), { ok: true, purged: 0 });
    // Login during the grace period cancels the deletion
    const back = await login({ input: { nickname: 'Alice', recovery_code: reg.recoveryCode }, now: NOW, users, sessions, identity });
    assert.equal(back.deletionCancelled, true);
    assert.equal(users.findByUid(reg.account.uid).purgeAt, null);
    // Schedule again, log in after the deadline → purged on the next sweep
    await requestAccountDeletion({ uid: reg.account.uid, now: NOW, users, sessions, graceDays: 7 });
    const after = new Date(Date.parse(NOW) + 8 * DAY_MS).toISOString();
    assert.deepEqual(await purgeExpiredAccounts({ now: after, users }), { ok: true, purged: 1 });
    assert.equal(users.findByUid(reg.account.uid), null);
    await assert.rejects(() => cancelAccountDeletion({ uid: reg.account.uid, now: after, users }), NotFoundError);
  });

  test('cancelAccountDeletion clears the deadline directly', async () => {
    const reg = await doRegister({ nickname: 'Alice' });
    await requestAccountDeletion({ uid: reg.account.uid, now: NOW, users, sessions, graceDays: 7 });
    await assert.deepEqual(await cancelAccountDeletion({ uid: reg.account.uid, now: NOW, users }), { ok: true });
    assert.equal(users.findByUid(reg.account.uid).purgeAt, null);
    await assert.rejects(
      () => cancelAccountDeletion({ uid: 'ghost', now: NOW, users }),
      NotFoundError,
    );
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
