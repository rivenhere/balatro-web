import { ValidationError } from '../../domain/errors.js';
import { cleanText } from '../../domain/text.js';
import { requirePassword } from '../../domain/password.js';

const MAX_ATTEMPTS = 5;

/** Normalize a typed code: upper case, Crockford look-alikes, strip separators/spaces. */
export function normalizeResetCode(value) {
  if (typeof value !== 'string') return '';
  return value.toUpperCase().replace(/[IL]/g, '1').replace(/O/g, '0').replace(/[^0-9A-Z]/g, '');
}

/**
 * Use case: redeem an emailed one-time code to set a new password.
 * All sessions of the account are dropped so the new password is required everywhere.
 */
export async function resetPassword({ input, now, users, sessions, resets, identity }) {
  const email = cleanText(input?.email, 254).toLowerCase();
  const code = normalizeResetCode(input?.code);
  const password = requirePassword(input?.password);
  if (!email || code.length !== 10) {
    throw new ValidationError('invalid reset code', 'invalid reset code');
  }

  const user = users.findByEmail(email);
  const row = user ? resets.findByUid(user.uid) : null;
  const fresh = row && Date.parse(row.expiresAt) > Date.parse(now) && row.attempts < MAX_ATTEMPTS;
  const valid = fresh && identity.hexTokensEqual(identity.hashToken(code), row.codeHash);
  if (!valid) {
    if (fresh) resets.bumpAttempts(row.codeHash);
    throw new ValidationError('invalid reset code', 'invalid reset code');
  }

  const { saltHex, hashHex } = identity.hashPassword(password);
  users.updatePassword({ uid: user.uid, passSalt: saltHex, passHash: hashHex, updatedAt: now });
  sessions.deleteByUid(user.uid);
  resets.deleteByUid(user.uid);
  return { ok: true };
}
