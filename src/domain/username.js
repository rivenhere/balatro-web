import { ValidationError } from './errors.js';

/**
 * Account username rule: 3–20 characters, starts with an ASCII letter, then letters / digits / underscore.
 * The username is the login handle; it is chosen at registration and only admins may change it later.
 * Uniqueness is case-insensitive (the repository compares with COLLATE NOCASE) while the stored value
 * keeps the casing the player picked.
 */
const USERNAME_RE = /^[A-Za-z][A-Za-z0-9_]{2,19}$/;

export function isValidUsername(value) {
  return typeof value === 'string' && USERNAME_RE.test(value.trim());
}

export function requireUsername(value) {
  const username = typeof value === 'string' ? value.trim() : '';
  if (!USERNAME_RE.test(username)) throw new ValidationError('invalid username', 'invalid username');
  return username;
}
