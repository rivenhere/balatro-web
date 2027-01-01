import { ConflictError, NotFoundError } from '../../domain/errors.js';
import { ROLE_OWNER, roleOf } from '../../domain/roles.js';

/**
 * Use case: request account deletion. The account enters a grace period (default 7 days,
 * admin-configurable) during which logging back in cancels the deletion; the caller is logged
 * out immediately. When the deadline passes, the purge use case removes everything.
 * The owner account (main admin) can never be deleted: the site must always keep an owner.
 */
export async function requestAccountDeletion({ uid, now, users, sessions, graceDays }) {
  const user = users.findByUid(uid);
  if (user === null) throw new NotFoundError('account not found');
  if (roleOf(user) === ROLE_OWNER) throw new ConflictError('cannot delete owner', 'cannot delete owner');

  const purgeAt = new Date(Date.parse(now) + graceDays * 86400000).toISOString();
  users.setPurgeAt({ uid, purgeAt, updatedAt: now });
  sessions.deleteByUid(uid);
  return { ok: true, purgeAt };
}
