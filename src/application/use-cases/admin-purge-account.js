import { ConflictError, DomainError, NotFoundError } from '../../domain/errors.js';

/**
 * Use case: immediately purge one account and all its owned data (admin action).
 * Bypasses the deletion grace period on purpose: the admin panel is the escape hatch
 * for users who lost access to their account. Linked online board records are cleared first.
 * Admins cannot purge their own account (same guard as self-lock): it would drop their
 * session and could leave the site without an admin; self-service deletion stays in the
 * personal center with its grace period.
 */
export async function adminPurgeAccount({ uid, actorUid = null, users, online = null }) {
  const user = users.findByUid(uid);
  if (user === null) throw new NotFoundError('account not found');
  if (actorUid && uid === actorUid) throw new ConflictError('cannot delete self', 'cannot delete self');
  if (user.onlineCid && online) {
    try {
      await online.leave({ cid: user.onlineCid, deleteScores: true });
    } catch {
      throw new DomainError('online unavailable', 'online unavailable', 503);
    }
  }
  users.purge(uid);
  return { ok: true };
}
