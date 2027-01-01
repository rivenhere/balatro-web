import { ValidationError } from './errors.js';

/**
 * Local account password rule: 8–128 printable characters, no control characters.
 * Passwords are never stored in the clear; hashing lives in the infrastructure crypto adapter.
 */
export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 128;
const CONTROL_RE = /[\u0000-\u001f\u007f]/;

export function requirePassword(value) {
  if (typeof value !== 'string' || value.length < PASSWORD_MIN_LENGTH || value.length > PASSWORD_MAX_LENGTH || CONTROL_RE.test(value)) {
    throw new ValidationError('invalid password', 'invalid password');
  }
  return value;
}

/** Accept login by nickname or email (trimmed, bounded). */
export function accountIdentifier(value) {
  if (typeof value !== 'string') return '';
  return value.replace(CONTROL_RE, '').trim().slice(0, 254);
}
