import { NotFoundError } from '../../domain/errors.js';

/**
 * Use case: immediately purge one account and all its owned data (admin action).
 * Bypasses the deletion grace period on purpose: the admin panel is the escape hatch
 * for users who lost access to their account.
 */
export async function adminPurgeAccount({ uid, users }) {
  const user = users.findByUid(uid);
  if (user === null) throw new NotFoundError('account not found');
  users.purge(uid);
  return { ok: true };
}
