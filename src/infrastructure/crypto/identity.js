import { createHash, pbkdf2Sync, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';

/**
 * Local account crypto (infrastructure detail, node:crypto only).
 * Passwords are salted with 16 random bytes and derived via PBKDF2-SHA256 (210k iterations);
 * only the salt and derived 32-byte hash are stored — never the password itself.
 * Recovery codes / Ed25519 identity material belong to the online leaderboard, not this server.
 */
const PBKDF2_ITERATIONS = 210_000;
const PBKDF2_KEYLEN = 32;
const INVITE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'; // Crockford: no I L O U

/** { saltHex, hashHex } for a password. */
export function hashPassword(password) {
  const salt = randomBytes(16);
  const hash = pbkdf2Sync(String(password), salt, PBKDF2_ITERATIONS, PBKDF2_KEYLEN, 'sha256');
  return { saltHex: salt.toString('hex'), hashHex: hash.toString('hex') };
}

/** Constant-time verification of a password against stored salt + hash; false when incomplete. */
export function verifyPassword(password, saltHex, hashHex) {
  if (typeof saltHex !== 'string' || typeof hashHex !== 'string' || saltHex.length === 0 || hashHex.length === 0) {
    return false;
  }
  const expected = Buffer.from(hashHex, 'hex');
  if (expected.length !== PBKDF2_KEYLEN) return false;
  const actual = pbkdf2Sync(String(password), Buffer.from(saltHex, 'hex'), PBKDF2_ITERATIONS, PBKDF2_KEYLEN, 'sha256');
  return timingSafeEqual(actual, expected);
}

/** Random session token (base64url, 32 bytes of entropy). */
export function createSessionToken() {
  return randomBytes(32).toString('base64url');
}

/** Random account id (UUID v4). */
export function createUid() {
  return randomUUID();
}

/** Random cloud ID for the official online leaderboard (same shape as the browser's device ID). */
export function createOnlineCid() {
  const hex = randomBytes(6).toString('hex');
  return `bal-${hex.slice(0, 4)}-${hex.slice(4, 8)}-${hex.slice(8, 12)}`;
}

/** Stored session key: SHA256(token), hex — the raw token is only ever held by the client cookie. */
export function hashToken(token) {
  return createHash('sha256').update(String(token)).digest('hex');
}

function crockfordGroup(size) {
  const chars = [];
  while (chars.length < size) {
    const byte = randomBytes(1)[0];
    if (byte < 248) chars.push(INVITE_ALPHABET[byte % 32]); // rejection keeps the distribution uniform
  }
  return chars.join('');
}

/** One-time registration invite code: INV-XXXXX-XXXXX-XXXXX (Crockford alphabet, no I L O U). */
export function createInviteCode() {
  return `INV-${crockfordGroup(5)}-${crockfordGroup(5)}-${crockfordGroup(5)}`;
}

/** One-time email password-reset code: XXXXX-XXXXX (50 bits of entropy). */
export function createResetCode() {
  return `${crockfordGroup(5)}-${crockfordGroup(5)}`;
}

export function createTicketId() {
  return randomUUID();
}

/** Anonymous ticket lookup code: TK-XXXXX-XXXXX-XXXXX (75 bits of entropy, Crockford alphabet). */
export function createTicketCode() {
  return `TK-${crockfordGroup(5)}-${crockfordGroup(5)}-${crockfordGroup(5)}`;
}

/** Constant-time comparison of two same-length hex strings. */
export function hexTokensEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  try {
    return timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
  } catch {
    return false;
  }
}
