import { DomainError, NotFoundError } from '../../domain/errors.js';

/**
 * Use case: immediately purge one account and all its owned data (admin action).
 * Bypasses the deletion grace period on purpose: the admin panel is the escape hatch
 * for users who lost access to their account. Linked online board records are cleared first.
 */
export async function adminPurgeAccount({ uid, users, online = null }) {
  const user = users.findByUid(uid);
  if (user === null) throw new NotFoundError('account not found');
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
