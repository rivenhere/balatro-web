import { permissionsOf, roleOf } from '../../domain/roles.js';

/**
 * Use case: resolve the current session into an account summary, or null when there is no
 * valid session (unknown/expired token, the account was purged meanwhile, or it is locked).
 * Locking already drops sessions; this check keeps stale ones unusable as well.
 */
export async function getSession({ sessionToken, users, sessions, identity, now }) {
  if (!sessionToken) return null;
  const tokenHash = identity.hashToken(sessionToken);
  const session = sessions.findByTokenHash(tokenHash);
  if (session === null) return null;

  const user = users.findByUid(session.uid);
  if (user === null || user.lockedAt) {
    sessions.delete(tokenHash);
    return null;
  }
  sessions.touch(tokenHash, now);
  const role = roleOf(user);
  return {
    uid: user.uid,
    username: user.username,
    nickname: user.nickname,
    email: user.email,
    isAdmin: role !== 'player',
    role,
    permissions: permissionsOf(user),
    purgeAt: user.purgeAt,
    lastRenameAt: user.lastRenameAt ?? null,
    onlineCid: user.onlineCid ?? null,
  };
}
