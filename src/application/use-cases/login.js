import { DomainError, UnauthorizedError, ValidationError } from '../../domain/errors.js';
import { accountIdentifier } from '../../domain/password.js';
import { permissionsOf, roleOf } from '../../domain/roles.js';

/**
 * Use case: log in to a local account with username (or email) + password. The nickname is a
 * player-changeable display name and is no longer accepted as a login identifier.
 * Logging back in cancels a pending account deletion (grace period). An account locked by the
 * admin is refused after the password check (wrong passwords stay uniform invalid credentials).
 */
export async function login({ input, now, users, sessions, identity }) {
  const who = accountIdentifier(input?.account ?? input?.username ?? input?.email);
  const password = typeof input?.password === 'string' ? input.password : '';
  if (!who || !password) throw new ValidationError('name and password required', 'name and password required');

  const user = users.findByUsername(who) ?? users.findByEmail(who);
  const verified = user !== null && identity.verifyPassword(password, user.passSalt, user.passHash);
  if (!verified) throw new UnauthorizedError('invalid credentials', 'invalid credentials');
  if (user.lockedAt) throw new DomainError('account locked', 'account locked', 403);

  let deletionCancelled = false;
  if (user.purgeAt) {
    users.setPurgeAt({ uid: user.uid, purgeAt: null, updatedAt: now });
    deletionCancelled = true;
  }

  const token = identity.createSessionToken();
  sessions.create({ tokenHash: identity.hashToken(token), uid: user.uid, createdAt: now, lastSeen: now });

  const role = roleOf(user);
  return {
    ok: true,
    account: {
      uid: user.uid,
      username: user.username,
      nickname: user.nickname,
      email: user.email,
      isAdmin: role !== 'player',
      role,
      permissions: permissionsOf(user),
    },
    deletionCancelled,
    token,
  };
}
