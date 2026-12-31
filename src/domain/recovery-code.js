import { createHash, randomBytes } from 'node:crypto';

import { ValidationError } from './errors.js';

/**
 * Recovery code (domain rule): 20 Crockford base32 characters formatted as BAL-XXXXX-XXXXX-XXXXX-XXXXX.
 * The code is the account's only credential (no password): it encrypts the Ed25519 seed and proves
 * identity at login. The server stores only SHA256(normalized code + ':' + uid) — never the code itself.
 */
export const RECOVERY_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'; // Crockford: no I L O U
export const RECOVERY_LENGTH = 20;
export const RECOVERY_PREFIX = 'BAL';

/**
 * Canonical form: "BAL" + 20 Crockford characters (uppercase, no separators).
 * Confusable characters in the body map I/L -> 1 and O -> 0; the fixed BAL prefix is protected
 * from that mapping, and a missing prefix is restored so pasted fragments still match the hash.
 */
export function normalizeRecoveryCode(value) {
  const raw = String(value ?? '').toUpperCase().replace(/[^0-9A-Z]/g, '');
  const hasPrefix = raw.startsWith(RECOVERY_PREFIX);
  const body = (hasPrefix ? raw.slice(RECOVERY_PREFIX.length) : raw)
    .replace(/I/g, '1')
    .replace(/L/g, '1')
    .replace(/O/g, '0');
  return hasPrefix ? RECOVERY_PREFIX + body : RECOVERY_PREFIX + body;
}

/** True when the canonical code is exactly BAL + 20 well-formed Crockford characters. */
export function isValidRecoveryCode(value) {
  const normalized = normalizeRecoveryCode(value);
  if (normalized.length !== RECOVERY_PREFIX.length + RECOVERY_LENGTH) return false;
  if (!normalized.startsWith(RECOVERY_PREFIX)) return false;
  for (const ch of normalized.slice(RECOVERY_PREFIX.length)) {
    if (!RECOVERY_ALPHABET.includes(ch)) return false;
  }
  return true;
}

/** Generate a fresh recovery code: BAL- + 5 groups of 5 Crockford characters (100 bits). */
export function generateRecoveryCode() {
  const chars = [];
  while (chars.length < RECOVERY_LENGTH) {
    const bytes = randomBytes(RECOVERY_LENGTH);
    for (const byte of bytes) {
      if (byte < 248) chars.push(RECOVERY_ALPHABET[byte % 32]); // rejection keeps the distribution uniform
      if (chars.length === RECOVERY_LENGTH) break;
    }
  }
  const body = chars.join('').match(/.{5}/g).join('-');
  return `BAL-${body}`;
}

/** Stored verifier: SHA256(normalized code + ':' + uid), hex. */
export function recoveryCodeHash(code, uid) {
  return createHash('sha256').update(`${normalizeRecoveryCode(code)}:${uid}`).digest('hex');
}

/** Validate a submitted code, returning the normalized form; throws ValidationError when malformed. */
export function requireRecoveryCode(value) {
  const normalized = normalizeRecoveryCode(value);
  if (!isValidRecoveryCode(normalized)) {
    throw new ValidationError('invalid recovery code', 'invalid recovery code');
  }
  return normalized;
}
