import { ConflictError, DomainError, NotFoundError } from '../../domain/errors.js';
import { roleOf, ROLE_OWNER, ROLE_PLAYER } from '../../domain/roles.js';

/**
 * Use case: transfer site ownership to another account (owner only).
 * The current owner becomes a regular player (from then on it may delete its account);
 * the target becomes the new owner. Locked or pending-deletion targets are refused so the
 * site never ends up with an owner who cannot log in or is about to be purged.
 */
export async function adminTransferOwner({ uid, actor = null, now, users }) {
  if (actor === null || roleOf(actor) !== ROLE_OWNER) throw new DomainError('forbidden', 'forbidden', 403);
  const target = users.findByUid(uid);
  if (target === null) throw new NotFoundError('account not found');
  if (target.uid === actor.uid) throw new ConflictError('cannot transfer to self', 'cannot transfer to self');
  if (target.lockedAt || target.purgeAt || roleOf(target) === ROLE_OWNER) {
    throw new ConflictError('target unavailable', 'target unavailable');
  }

  users.setRole({ uid: actor.uid, role: ROLE_PLAYER, permissions: [], updatedAt: now });
  users.setRole({ uid: target.uid, role: ROLE_OWNER, permissions: [], updatedAt: now });
  return { ok: true, owner_uid: target.uid };
}
