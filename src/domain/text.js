import { ValidationError } from './errors.js';

const CID_RE = /^[A-Za-z0-9_-]{4,64}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CONTROL_RE = /[\u0000-\u001f\u007f]/g;
// Nicknames are rendered into HTML (always escaped at the sink too); refuse markup-significant characters at the input boundary as defence in depth.
const NAME_FORBIDDEN_RE = /[<>&"'`]/;

export function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function cleanText(value, max = 200) {
  if (typeof value !== 'string') return '';
  return value.replace(CONTROL_RE, '').trim().slice(0, max);
}

export function normalizeName(value) {
  const name = cleanText(value, 200).replace(/\s+/g, ' ');
  if (!name || name.length > 20 || NAME_FORBIDDEN_RE.test(name)) throw new ValidationError('invalid name');
  return name;
}

export function isValidName(value) {
  try {
    normalizeName(value);
    return true;
  } catch {
    return false;
  }
}

export function requireCid(value) {
  const cid = cleanText(value, 64);
  if (!CID_RE.test(cid)) throw new ValidationError('invalid cid');
  return cid;
}

export function isValidCid(value) {
  return typeof value === 'string' && CID_RE.test(cleanText(value, 64));
}

export function requireEmail(value) {
  const email = cleanText(value, 254);
  if (!EMAIL_RE.test(email)) throw new ValidationError('invalid email', 'invalid email');
  return email;
}

/** Normalize an optional email form field: missing/blank clears it (null), otherwise validated. */
export function optionalEmail(value) {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string' || value.trim() === '') return null;
  return requireEmail(value);
}

/** True when two optional emails are the same address ignoring case and blanks. */
export function sameEmail(a, b) {
  return String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
}

export function isValidEmail(value) {
  return typeof value === 'string' && EMAIL_RE.test(cleanText(value, 254));
}

export function toInt(value, min, max, fallback = 0) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(n)));
}

export function toNumber(value, max = 1e30, fallback = 0) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return fallback;
  return Math.min(n, max);
}

export function toBool(value) {
  return value === true || value === 'true' || value === 1 || value === '1';
}
