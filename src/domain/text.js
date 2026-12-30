/**
 * Domain value sanitization helpers: pure functions with no runtime or framework dependencies.
 * Semantics match the v0.2 Python version (strip control chars, trim, truncate by code point).
 */
export function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Strip ASCII control characters (< 0x20 and 0x7f), trim, then truncate by Unicode code point. */
export function cleanText(value, limit) {
  if (typeof value !== 'string') return '';
  let filtered = '';
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code >= 0x20 && code !== 0x7f) filtered += value[i];
  }
  return Array.from(filtered.trim()).slice(0, limit).join('');
}

/** Integer sanitization: non-numbers (booleans included) → 0, fractions truncate toward zero, non-finite → 0. */
export function toInteger(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  return Math.trunc(value);
}

/** Score sanitization: must be a non-negative finite number, otherwise null. */
export function parseScore(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null;
  return value;
}
