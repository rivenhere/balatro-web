import { UnauthorizedError } from '../../domain/errors.js';
import { requirePassword } from '../../domain/password.js';

/** Use case: change the current account's password after verifying the old one. */
export async function changePassword({ uid, input, now, users, identity }) {
  const user = users.findByUid(uid);
  const oldPassword = typeof input?.old_password === 'string' ? input.old_password : '';
  if (user === null || !identity.verifyPassword(oldPassword, user.passSalt, user.passHash)) {
    throw new UnauthorizedError('invalid credentials', 'invalid credentials');
  }
  const newPassword = requirePassword(input?.new_password);
  const { saltHex, hashHex } = identity.hashPassword(newPassword);
  users.updatePassword({ uid, passSalt: saltHex, passHash: hashHex, updatedAt: now });
  return { ok: true };
}
