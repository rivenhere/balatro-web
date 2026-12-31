import { UnauthorizedError } from '../../domain/errors.js';
import {
  generateRecoveryCode,
  normalizeRecoveryCode,
  recoveryCodeHash,
  requireRecoveryCode,
} from '../../domain/recovery-code.js';

/**
 * Use case: regenerate the recovery code. Requires the current (old) code — it both proves
 * identity and unlocks the seed for re-encryption; the old code stops working immediately.
 */
export async function regenerateRecoveryCode({ uid, input, now, users, identity }) {
  const oldCode = requireRecoveryCode(input?.old_code);
  const user = users.findByUid(uid);
  if (user === null || recoveryCodeHash(oldCode, user.uid) !== user.recoveryHash) {
    throw new UnauthorizedError('invalid credentials', 'invalid credentials');
  }

  let seed;
  try {
    seed = identity.decryptSeed(user.privkeyEnc, oldCode);
    if (!identity.publicKeyOf(seed).equals(Buffer.from(user.pubkey, 'hex'))) {
      throw new Error('pubkey mismatch');
    }
  } catch {
    throw new UnauthorizedError('invalid credentials', 'invalid credentials');
  }

  const recoveryCode = generateRecoveryCode();
  const privkeyEnc = identity.encryptSeed(seed, normalizeRecoveryCode(recoveryCode));
  users.updateIdentity({
    uid,
    privkeyEnc,
    recoveryHash: recoveryCodeHash(recoveryCode, uid),
    updatedAt: now,
  });
  return { ok: true, recoveryCode };
}
