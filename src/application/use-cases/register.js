import { ConflictError, ValidationError } from '../../domain/errors.js';
import { requirePassword } from '../../domain/password.js';
import { cleanText, normalizeName, requireEmail } from '../../domain/text.js';
import { requireUsername } from '../../domain/username.js';

/**
 * Use case: register a local account with username (login handle) + nickname (unique display name)
 * + optional email + password.
 * Owner bootstrap: when no admin exists the first account becomes the site owner — in invite mode
 * it is also exempt from the invite requirement (otherwise nobody could ever issue the first code).
 */
export async function register({ input, now, users, sessions, invites, identity, regMode }) {
  const username = requireUsername(input?.username);
  const nickname = normalizeName(input?.nickname);
  const hasEmail = input?.email !== undefined && input?.email !== null && input?.email !== '';
  const email = hasEmail ? requireEmail(input.email) : null;
  const password = requirePassword(input?.password);

  const bootstrapOwner = users.countAdmins() === 0;

  let invite = null;
  const inviteCode = cleanText(input?.invite, 64);
  if (regMode === 'invite' && !bootstrapOwner) {
    if (!inviteCode) throw new ValidationError('invite required', 'invite required');
    invite = invites.findByCode(inviteCode);
    if (invite === null || invite.usedBy !== null) {
      throw new ValidationError('invalid invite', 'invalid invite');
    }
  }

  if (users.existsUsername(username)) throw new ConflictError('username taken', 'username taken');
  if (users.existsNickname(nickname)) throw new ConflictError('nickname taken', 'nickname taken');
  if (email && users.existsEmail(email)) throw new ConflictError('email taken', 'email taken');

  const uid = identity.createUid();
  const { saltHex, hashHex } = identity.hashPassword(password);

  users.create({
    uid,
    username,
    nickname,
    email,
    isAdmin: bootstrapOwner,
    role: bootstrapOwner ? 'owner' : 'player',
    permissions: [],
    passSalt: saltHex,
    passHash: hashHex,
    purgeAt: null,
    createdAt: now,
    updatedAt: now,
  });
  if (invite !== null) invites.markUsed(invite.code, uid, now);

  const token = identity.createSessionToken();
  sessions.create({ tokenHash: identity.hashToken(token), uid, createdAt: now, lastSeen: now });

  return {
    ok: true,
    account: {
      uid,
      username,
      nickname,
      email,
      isAdmin: bootstrapOwner,
      role: bootstrapOwner ? 'owner' : 'player',
      permissions: [],
    },
    token,
  };
}
