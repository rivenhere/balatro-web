/**
 * Port: identity key material and session tokens.
 * The adapter (infrastructure/crypto) implements Ed25519 generation, recovery-code encryption
 * (PBKDF2 -> AES-256-GCM) and token hashing; the application layer only sees these operations.
 */
export class IdentityProvider {
  /** { seed: Buffer(32), publicKey: Buffer(32) }. */
  generate() {
    throw new Error('IdentityProvider.generate is not implemented');
  }

  /** Derive the raw public key from a seed (verifies a decrypted seed matches the stored pubkey). */
  publicKeyOf(_seed) {
    throw new Error('IdentityProvider.publicKeyOf is not implemented');
  }

  /** Encrypt a seed under a recovery code -> { saltHex, nonceHex, dataHex }. */
  encryptSeed(_seed, _recoveryCode) {
    throw new Error('IdentityProvider.encryptSeed is not implemented');
  }

  /** Decrypt a sealed seed; throws when the code is wrong. */
  decryptSeed(_sealed, _recoveryCode) {
    throw new Error('IdentityProvider.decryptSeed is not implemented');
  }

  /** Random session token string (client-side credential). */
  createSessionToken() {
    throw new Error('IdentityProvider.createSessionToken is not implemented');
  }

  /** Random account id (UUID v4). */
  createUid() {
    throw new Error('IdentityProvider.createUid is not implemented');
  }

  /** SHA256(token) hex — the stored session key. */
  hashToken(_token) {
    throw new Error('IdentityProvider.hashToken is not implemented');
  }

  /** One-time registration invite code (admin panel). */
  createInviteCode() {
    throw new Error('IdentityProvider.createInviteCode is not implemented');
  }

  /** Random ticket id (UUID v4). */
  createTicketId() {
    throw new Error('IdentityProvider.createTicketId is not implemented');
  }

  /** Constant-time comparison of two token hashes (admin cookie check). */
  hexTokensEqual(_a, _b) {
    throw new Error('IdentityProvider.hexTokensEqual is not implemented');
  }
}
