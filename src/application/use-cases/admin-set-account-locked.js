import { ConflictError, NotFoundError } from '../../domain/errors.js';
import { ROLE_OWNER, roleOf } from '../../domain/roles.js';

/**
 * Use case: lock or unlock an account from the admin panel.
 * A locked account cannot log in, and locking drops every existing session of that account.
 * Unlocking restores normal login. Admins cannot lock themselves: that would lock the current
 * panel session out. Co-admins can neither lock nor unlock the owner account.
 */
export async function adminSetAccountLocked({ uid, locked, actorUid = null, actor = null, now, users, sessions }) {
  const user = users.findByUid(uid);
  if (!user) throw new NotFoundError('account not found');

  const lock = locked === true || locked === 'true' || locked === 1 || locked === '1';
  const actorId = actor?.uid ?? actorUid;
  if (lock && actorId && uid === actorId) throw new ConflictError('cannot lock self', 'cannot lock self');
  if (roleOf(user) === ROLE_OWNER && actor !== null && roleOf(actor) !== ROLE_OWNER) {
    throw new ConflictError('cannot modify owner', 'cannot modify owner');
  }

  users.setLocked({ uid, lockedAt: lock ? (user.lockedAt ?? now) : null, updatedAt: now });
  if (lock) sessions.deleteByUid(uid);
  return { ok: true, locked: lock };
}
