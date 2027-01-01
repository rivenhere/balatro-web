import { ConflictError, DomainError, NotFoundError } from '../../domain/errors.js';
import { ROLE_OWNER, roleOf } from '../../domain/roles.js';

/**
 * Use case: immediately purge one account and all its owned data (admin action).
 * Bypasses the deletion grace period on purpose: the admin panel is the escape hatch
 * for users who lost access to their account. Linked online board records are cleared first.
 * Admins cannot purge their own account (same guard as self-lock), and co-admins can never
 * purge the owner account; self-service deletion stays in the personal center with its grace
 * period (and the owner cannot delete its account there either).
 */
export async function adminPurgeAccount({ uid, actorUid = null, actor = null, users, online = null }) {
  const user = users.findByUid(uid);
  if (user === null) throw new NotFoundError('account not found');
  const actorId = actor?.uid ?? actorUid;
  if (actorId && uid === actorId) throw new ConflictError('cannot delete self', 'cannot delete self');
  if (roleOf(user) === ROLE_OWNER && actor !== null && roleOf(actor) !== ROLE_OWNER) {
    throw new ConflictError('cannot delete owner', 'cannot delete owner');
  }
  const onlineOn = !online || typeof online.isEnabled !== 'function' || online.isEnabled() !== false;
  if (user.onlineCid && online && onlineOn) {
    try {
      await online.leave({ cid: user.onlineCid, deleteScores: true });
    } catch {
      throw new DomainError('online unavailable', 'online unavailable', 503);
    }
  }
  users.purge(uid);
  return { ok: true };
}
