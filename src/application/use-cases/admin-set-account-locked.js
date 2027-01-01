import { ConflictError, NotFoundError } from '../../domain/errors.js';

/**
 * Use case: lock or unlock an account from the admin panel.
 * A locked account cannot log in, and locking drops every existing session of that account.
 * Unlocking restores normal login. Admins cannot lock themselves: that would lock the current
 * panel session out (another admin, if any, can still do it).
 */
export async function adminSetAccountLocked({ uid, locked, actorUid = null, now, users, sessions }) {
  const user = users.findByUid(uid);
  if (!user) throw new NotFoundError('account not found');

  const lock = locked === true || locked === 'true' || locked === 1 || locked === '1';
  if (lock && actorUid && uid === actorUid) throw new ConflictError('cannot lock self', 'cannot lock self');

  users.setLocked({ uid, lockedAt: lock ? (user.lockedAt ?? now) : null, updatedAt: now });
  if (lock) sessions.deleteByUid(uid);
  return { ok: true, locked: lock };
}
