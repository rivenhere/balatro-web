import { NotFoundError } from '../../domain/errors.js';

/** Use case: cancel a pending account deletion (also happens implicitly at login). */
export async function cancelAccountDeletion({ uid, now, users }) {
  const user = users.findByUid(uid);
  if (user === null) throw new NotFoundError('account not found');
  users.setPurgeAt({ uid, purgeAt: null, updatedAt: now });
  return { ok: true };
}
