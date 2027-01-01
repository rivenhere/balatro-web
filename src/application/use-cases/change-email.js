import { ConflictError, UnauthorizedError } from '../../domain/errors.js';
import { optionalEmail, sameEmail } from '../../domain/text.js';

/**
 * Use case: change (or clear) the current account's email address.
 * The email is optional but doubles as a login identifier, so it must stay unique across accounts.
 * A missing `email` field leaves the address untouched; null / '' clears it.
 */
export async function changeEmail({ uid, input, now, users }) {
  const user = users.findByUid(uid);
  if (!user) throw new UnauthorizedError('unauthorized');
  if (input === null || input === undefined || input.email === undefined) {
    return { ok: true, email: user.email || null };
  }

  const email = optionalEmail(input.email);
  if (sameEmail(email, user.email)) return { ok: true, email: user.email || null };

  if (email !== null) {
    const owner = users.findByEmail(email);
    if (owner && owner.uid !== uid) throw new ConflictError('email taken', 'email taken');
  }

  users.updateEmail({ uid, email, updatedAt: now });
  return { ok: true, email };
}
