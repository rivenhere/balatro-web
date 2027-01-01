import { UnauthorizedError, ValidationError } from '../../domain/errors.js';
import { recoveryCodeHash, requireRecoveryCode } from '../../domain/recovery-code.js';
import { cleanText } from '../../domain/text.js';

/**
 * Use case: log in to a local account with nickname (or uid) + recovery code — the code is the
 * only credential. A pending account deletion (grace period) is cancelled by logging back in.
 */
export async function login({ input, now, users, sessions, identity }) {
  const who = cleanText(input?.nickname, 64) || cleanText(input?.uid, 64);
  const code = requireRecoveryCode(input?.recovery_code);
  if (!who) throw new ValidationError('name required', 'name required');

  const user = users.findByNickname(who) ?? users.findByUid(who);
  const verified = user !== null && recoveryCodeHash(code, user.uid) === user.recoveryHash;
  if (!verified) throw new UnauthorizedError('invalid credentials', 'invalid credentials');

  // Decrypting the seed double-checks the code and that the stored identity material is intact.
  try {
    const seed = identity.decryptSeed(user.privkeyEnc, code);
    const expected = Buffer.from(user.pubkey, 'hex');
    if (!identity.publicKeyOf(seed).equals(expected)) throw new Error('pubkey mismatch');
  } catch {
    throw new UnauthorizedError('invalid credentials', 'invalid credentials');
  }

  let deletionCancelled = false;
  if (user.purgeAt) {
    users.setPurgeAt({ uid: user.uid, purgeAt: null, updatedAt: now });
    deletionCancelled = true;
  }

  const token = identity.createSessionToken();
  sessions.create({ tokenHash: identity.hashToken(token), uid: user.uid, createdAt: now, lastSeen: now });

  return {
    ok: true,
    account: { uid: user.uid, nickname: user.nickname, email: user.email, isAdmin: user.isAdmin },
    deletionCancelled,
    token,
  };
}
