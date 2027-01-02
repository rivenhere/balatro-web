/**
 * Port: password hashing and session/identifier tokens.
 * The adapter (infrastructure/crypto) implements PBKDF2 password hashing and token hashing;
 * the application layer never touches node:crypto.
 */
export class IdentityProvider {
  /** Hash a password -> { saltHex, hashHex }. */
  hashPassword(_password) {
    throw new Error('IdentityProvider.hashPassword is not implemented');
  }

  /** Constant-time password verification against stored salt + hash. */
  verifyPassword(_password, _saltHex, _hashHex) {
    throw new Error('IdentityProvider.verifyPassword is not implemented');
  }

  /** Random session token string (client-side credential). */
  createSessionToken() {
    throw new Error('IdentityProvider.createSessionToken is not implemented');
  }

  /** Random account id (UUID v4). */
  createUid() {
    throw new Error('IdentityProvider.createUid is not implemented');
  }

  /** Random cloud ID bound to an account on the online leaderboard (bal-xxxx-xxxx-xxxx). */
  createOnlineCid() {
    throw new Error('IdentityProvider.createOnlineCid is not implemented');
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

  /** Random ticket lookup code shown once to the submitter (TK-XXXXX-XXXXX-XXXXX). */
  createTicketCode() {
    throw new Error('IdentityProvider.createTicketCode is not implemented');
  }

  /** Constant-time comparison of two token hashes. */
  hexTokensEqual(_a, _b) {
    throw new Error('IdentityProvider.hexTokensEqual is not implemented');
  }
}
