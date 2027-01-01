import { createCipheriv, createDecipheriv, createHash, createPrivateKey, createPublicKey, generateKeyPairSync, pbkdf2Sync, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';

import { RECOVERY_ALPHABET } from '../../domain/recovery-code.js';

/**
 * Ed25519 identity + recovery-code encryption (infrastructure detail, node:crypto only).
 *
 * The private seed (32 bytes) never touches the database in the clear: it is encrypted with
 * AES-256-GCM under a key derived from the recovery code (PBKDF2-SHA256, 210k iterations).
 * The server stores ciphertext + salt + nonce, and SHA256(code + uid) as the login verifier.
 */
const PBKDF2_ITERATIONS = 210_000;
const PBKDF2_KEYLEN = 32;
const PKCS8_ED25519_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');
const SPKI_ED25519_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');

/** Generate a new Ed25519 identity: { seed: Buffer(32), publicKey: Buffer(32) }. */
export function generateIdentity() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const pkcs8 = privateKey.export({ type: 'pkcs8', format: 'der' });
  const spki = publicKey.export({ type: 'spki', format: 'der' });
  return {
    seed: pkcs8.subarray(pkcs8.length - 32),
    publicKey: spki.subarray(spki.length - 32),
  };
}

/** Derive the raw public key (32 bytes) from a raw seed. */
export function publicKeyOf(seed) {
  const privateKey = createPrivateKey({
    key: Buffer.concat([PKCS8_ED25519_PREFIX, seed]),
    format: 'der',
    type: 'pkcs8',
  });
  const spki = createPublicKey(privateKey).export({ type: 'spki', format: 'der' });
  return spki.subarray(spki.length - 32);
}

function deriveKey(recoveryCode, salt) {
  return pbkdf2Sync(String(recoveryCode), salt, PBKDF2_ITERATIONS, PBKDF2_KEYLEN, 'sha256');
}

/** Encrypt the seed under a recovery code: { saltHex, nonceHex, dataHex } (ciphertext || GCM tag). */
export function encryptSeed(seed, recoveryCode) {
  const salt = randomBytes(16);
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', deriveKey(recoveryCode, salt), nonce);
  const encrypted = Buffer.concat([cipher.update(seed), cipher.final(), cipher.getAuthTag()]);
  return {
    saltHex: salt.toString('hex'),
    nonceHex: nonce.toString('hex'),
    dataHex: encrypted.toString('hex'),
  };
}

/**
 * Decrypt a sealed seed with a recovery code. Throws Error('identity decryption failed') when the
 * code is wrong or the ciphertext was tampered with (GCM tag mismatch).
 */
export function decryptSeed({ saltHex, nonceHex, dataHex }, recoveryCode) {
  const data = Buffer.from(dataHex, 'hex');
  if (data.length <= 16) throw new Error('identity decryption failed');
  const decipher = createDecipheriv(
    'aes-256-gcm',
    deriveKey(recoveryCode, Buffer.from(saltHex, 'hex')),
    Buffer.from(nonceHex, 'hex'),
  );
  decipher.setAuthTag(data.subarray(data.length - 16));
  try {
    return Buffer.concat([decipher.update(data.subarray(0, data.length - 16)), decipher.final()]);
  } catch {
    throw new Error('identity decryption failed');
  }
}

/** Random session token (base64url, 32 bytes of entropy). */
export function createSessionToken() {
  return randomBytes(32).toString('base64url');
}

/** Random account id (UUID v4). */
export function createUid() {
  return randomUUID();
}

/** Stored session key: SHA256(token), hex — the raw token is only ever held by the client cookie. */
export function hashToken(token) {
  return createHash('sha256').update(String(token)).digest('hex');
}

/** One-time registration invite code: INV-XXXXX-XXXXX-XXXXX (Crockford alphabet, no I L O U). */
export function createInviteCode() {
  const group = () => {
    const chars = [];
    while (chars.length < 5) {
      const byte = randomBytes(1)[0];
      if (byte < 248) chars.push(RECOVERY_ALPHABET[byte % 32]); // rejection keeps the distribution uniform
    }
    return chars.join('');
  };
  return `INV-${group()}-${group()}-${group()}`;
}

export function createTicketId() {
  return randomUUID();
}

/** Constant-time comparison of two same-length hex strings (admin token cookies). */
export function hexTokensEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  try {
    return timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
  } catch {
    return false;
  }
}
