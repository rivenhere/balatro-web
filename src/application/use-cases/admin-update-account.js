import { ConflictError, NotFoundError } from '../../domain/errors.js';
import { requirePassword } from '../../domain/password.js';
import { optionalEmail, sameEmail } from '../../domain/text.js';
import { renameAccount } from './rename-account.js';

/**
 * Use case: edit an account from the admin panel.
 *   - nickname: delegated to the rename use case so a linked online board name stays in sync;
 *     the admin change bypasses the self-service cooldown and does not stamp a new one.
 *   - email: changed or cleared (null / '') with the same uniqueness rule as self-service.
 *   - password: admin reset without the old password; every session of the target account is
 *     dropped so the new password is required everywhere.
 * All local fields are validated before the (possibly remote) rename is issued, so a rejected
 * edit never leaves a half-applied change behind.
 */
export async function adminUpdateAccount({ uid, input, now, users, sessions, identity, online = null }) {
  const user = users.findByUid(uid);
  if (!user) throw new NotFoundError('account not found');

  const hasEmail = input !== null && input !== undefined && Object.prototype.hasOwnProperty.call(input, 'email');
  let email;
  if (hasEmail) {
    email = optionalEmail(input.email);
    if (email !== null && !sameEmail(email, user.email)) {
      const owner = users.findByEmail(email);
      if (owner && owner.uid !== uid) throw new ConflictError('email taken', 'email taken');
    }
  }

  const rawPassword = input?.password;
  const password = typeof rawPassword === 'string' && rawPassword !== '' ? requirePassword(rawPassword) : null;

  if (input !== null && input !== undefined && input.nickname !== undefined) {
    await renameAccount({ uid, input: { nickname: input.nickname }, now, users, online, admin: true });
  }

  if (hasEmail && !sameEmail(email, user.email)) {
    users.updateEmail({ uid, email, updatedAt: now });
  }

  if (password !== null) {
    const { saltHex, hashHex } = identity.hashPassword(password);
    users.updatePassword({ uid, passSalt: saltHex, passHash: hashHex, updatedAt: now });
    sessions.deleteByUid(uid);
  }

  return { ok: true };
}
