import { ConflictError, NotFoundError, ValidationError } from '../../domain/errors.js';
import {
  hasPermission,
  normalizePermissions,
  roleOf,
  ROLE_ADMIN,
  ROLE_OWNER,
  ROLE_PLAYER,
} from '../../domain/roles.js';

/**
 * Use case: grant or revoke a co-admin role and pick its permission set (admin panel).
 *   - the owner account can never be targeted here (ownership only moves via adminTransferOwner)
 *   - nobody can change their own role/permissions
 *   - co-admins holding the `admins` permission may grant/revoke other co-admins, but may only
 *     grant permissions they hold themselves (no privilege escalation)
 */
export async function adminSetAccountRole({ uid, role, permissions = [], actor = null, now, users }) {
  const target = users.findByUid(uid);
  if (target === null) throw new NotFoundError('account not found');
  if (roleOf(target) === ROLE_OWNER) throw new ConflictError('cannot modify owner', 'cannot modify owner');
  if (actor && actor.uid === uid) throw new ConflictError('cannot modify self', 'cannot modify self');
  if (role !== ROLE_ADMIN && role !== ROLE_PLAYER) throw new ValidationError('invalid role', 'invalid role');

  let perms = [];
  if (role === ROLE_ADMIN) {
    const normalized = normalizePermissions(permissions);
    if (normalized === null) throw new ValidationError('invalid permission', 'invalid permission');
    if (actor && roleOf(actor) !== ROLE_OWNER) {
      for (const permission of normalized) {
        if (!hasPermission(actor, permission)) {
          throw new ConflictError('cannot grant permission', 'cannot grant permission');
        }
      }
    }
    perms = normalized;
  }

  users.setRole({ uid, role, permissions: perms, updatedAt: now });
  return { ok: true, role, permissions: perms };
}
