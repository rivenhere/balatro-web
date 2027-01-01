import { roleOf, ROLE_ADMIN, ROLE_OWNER } from '../../domain/roles.js';

/**
 * Startup guard: guarantees the site has exactly one owner whenever any account exists.
 *   - an owner already exists            → nothing to do
 *   - only co-admins exist               → the earliest created co-admin becomes the owner
 *   - only players exist (legacy state)  → the earliest created account becomes the owner
 *   - empty database                     → nothing to do (the first registration bootstraps the owner)
 * This replaces the old "next registration becomes admin" fallback: a site without an admin can
 * never be taken over by whoever registers next. Returns { ok: true, promoted: uid | null }.
 */
export function ensureOwner({ users, now }) {
  const accounts = users.listAll();
  if (accounts.length === 0) return { ok: true, promoted: null };
  if (accounts.some((account) => roleOf(account) === ROLE_OWNER)) return { ok: true, promoted: null };
  const admins = accounts.filter((account) => roleOf(account) === ROLE_ADMIN);
  const pick = admins.length > 0 ? admins[0] : accounts[0];
  users.setRole({ uid: pick.uid, role: ROLE_OWNER, permissions: [], updatedAt: now });
  return { ok: true, promoted: pick.uid };
}
