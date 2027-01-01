/**
 * Account roles and admin-panel permissions (pure domain rules, no runtime APIs).
 *   owner  — the site owner (main admin), exactly one per site; has every permission and cannot be
 *            deleted, locked, demoted or edited by anyone else
 *   admin  — co-admin with an explicit permission list (may be granted the full set)
 *   player — regular player without admin-panel access
 */
export const ROLE_OWNER = 'owner';
export const ROLE_ADMIN = 'admin';
export const ROLE_PLAYER = 'player';
export const ROLES = [ROLE_OWNER, ROLE_ADMIN, ROLE_PLAYER];

/** Admin-panel capability keys, one per management area. */
export const PERMISSIONS = ['accounts', 'invites', 'tickets', 'scores', 'settings', 'admins'];

/** Effective role of a stored account (legacy rows only carry isAdmin). */
export function roleOf(user) {
  if (user === null || user === undefined) return ROLE_PLAYER;
  if (user.role === ROLE_OWNER || user.role === ROLE_ADMIN || user.role === ROLE_PLAYER) return user.role;
  return user.isAdmin ? ROLE_ADMIN : ROLE_PLAYER;
}

/** True when the role value is one of the three known roles. */
export function isRole(value) {
  return ROLES.includes(value);
}

/** Effective admin-panel permissions of an account (the owner has every permission). */
export function permissionsOf(user) {
  const role = roleOf(user);
  if (role === ROLE_OWNER) return PERMISSIONS.slice();
  if (role !== ROLE_ADMIN) return [];
  const list = Array.isArray(user.permissions) ? user.permissions : [];
  return PERMISSIONS.filter((permission) => list.includes(permission));
}

/** Whether the account may use an admin-panel capability. */
export function hasPermission(user, permission) {
  return permissionsOf(user).includes(permission);
}

/** Normalize a permission list: dedupes and keeps only known keys; null when the input is invalid. */
export function normalizePermissions(value) {
  if (value === null || value === undefined) return [];
  if (!Array.isArray(value)) return null;
  const out = [];
  for (const item of value) {
    if (typeof item !== 'string' || !PERMISSIONS.includes(item)) return null;
    if (!out.includes(item)) out.push(item);
  }
  return out;
}
