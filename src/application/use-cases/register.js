import { ConflictError, ValidationError } from '../../domain/errors.js';
import {
  generateRecoveryCode,
  normalizeRecoveryCode,
  recoveryCodeHash,
} from '../../domain/recovery-code.js';
import { cleanText, normalizeName, requireEmail } from '../../domain/text.js';

/**
 * Use case: register a local account.
 * The server generates the Ed25519 identity and the recovery code (returned once), encrypts the
 * seed under the code, and opens a session right away.
 * Admin bootstrap: when no admin exists the first account becomes the admin — in invite mode it
 * is also exempt from the invite requirement (otherwise nobody could ever issue the first code).
 */
export async function register({ input, now, users, sessions, invites, identity, regMode }) {
  const nickname = normalizeName(input?.nickname);
  const hasEmail = input?.email !== undefined && input?.email !== null && input?.email !== '';
  const email = hasEmail ? requireEmail(input.email) : null;

  const bootstrapAdmin = users.countAdmins() === 0;

  let invite = null;
  const inviteCode = cleanText(input?.invite, 64);
  if (regMode === 'invite' && !bootstrapAdmin) {
    if (!inviteCode) throw new ValidationError('invite required', 'invite required');
    invite = invites.findByCode(inviteCode);
    if (invite === null || invite.usedBy !== null) {
      throw new ValidationError('invalid invite', 'invalid invite');
    }
  }

  if (users.existsNickname(nickname)) throw new ConflictError('nickname taken', 'nickname taken');

  const uid = identity.createUid();
  const recoveryCode = generateRecoveryCode();
  // PBKDF2 runs on the canonical (normalized) code, so login input like "bal-ab01l-…"
  // derives the same key as long as the characters normalize identically
  const canonicalCode = normalizeRecoveryCode(recoveryCode);
  const { seed, publicKey } = identity.generate();
  const privkeyEnc = identity.encryptSeed(seed, canonicalCode);

  users.create({
    uid,
    nickname,
    email,
    isAdmin: bootstrapAdmin,
    pubkey: publicKey,
    privkeyEnc,
    recoveryHash: recoveryCodeHash(recoveryCode, uid),
    purgeAt: null,
    createdAt: now,
    updatedAt: now,
  });
  if (invite !== null) invites.markUsed(invite.code, uid, now);

  const token = identity.createSessionToken();
  sessions.create({ tokenHash: identity.hashToken(token), uid, createdAt: now, lastSeen: now });

  return {
    ok: true,
    account: { uid, nickname, email, isAdmin: bootstrapAdmin },
    recoveryCode,
    token,
  };
}
