import { createHash } from 'node:crypto';
import { ValidationError } from '../errors.js';
import { isPlainObject } from '../text.js';

export const MAX_SAVE_BYTES = 8 * 1024 * 1024;
export const MAX_FILES = 128;
// Slots: 0 = shared files (root files like settings.jkr / metrics.jkr), 1..3 = the three game profile directories
export const SAVE_SLOTS = [0, 1, 2, 3];
export const EMPTY_SAVE = Buffer.from('{"version":1,"files":{}}', 'utf8');

const FILE_PATH_PATTERN = /^[A-Za-z0-9_.\-/]+$/;
// Standard base64 (correct padding, no whitespace), equivalent to Python base64.b64decode(value, validate=True)
const BASE64_PATTERN = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

const utf8 = new TextDecoder('utf-8', { fatal: true });

/** Snapshot revision: a strong ETag of sha256(payload). */
export function revisionOf(payload) {
  return `"${createHash('sha256').update(payload).digest('hex')}"`;
}

/** Parse a slot parameter (URL string or number); return 0..3 when valid, otherwise null. */
export function parseSlot(value) {
  if (typeof value === 'number') {
    return Number.isInteger(value) && value >= 0 && value <= 3 ? value : null;
  }
  if (typeof value === 'string' && /^[0-3]$/.test(value)) return Number(value);
  return null;
}

/**
 * Assign a SAVE_DIR-relative path to a slot:
 *   "1/profile.jkr" → { slot: 1, key: "profile.jkr" }
 *   "settings.jkr"  → { slot: 0, key: "settings.jkr" }
 */
export function bucketOfPath(key) {
  const match = /^([123])\/(.+)$/.exec(key);
  return match ? { slot: Number(match[1]), key: match[2] } : { slot: 0, key };
}

/** Group a flat file table by slot (used to migrate legacy whole snapshots). */
export function partitionFiles(files) {
  const buckets = { 0: {}, 1: {}, 2: {}, 3: {} };
  for (const [key, value] of Object.entries(files)) {
    const { slot, key: relative } = bucketOfPath(key);
    buckets[slot][relative] = value;
  }
  return buckets;
}

/** Canonical snapshot bytes: serialize with sorted files keys, matching the frontend canonical() (ETag semantics). */
export function canonicalSave(files) {
  const sorted = {};
  for (const key of Object.keys(files).sort()) sorted[key] = files[key];
  return Buffer.from(JSON.stringify({ version: 1, files: sorted }), 'utf8');
}

/** Parse a stored snapshot and return the files map (stored content is already validated). */
export function parseSaveFiles(payload) {
  const parsed = JSON.parse(utf8.decode(payload));
  return parsed.files;
}

function isValidSavePath(key) {
  if (!key || key.length > 256 || !FILE_PATH_PATTERN.test(key)) return false;
  if (key.startsWith('/')) return false;
  const parts = key.split('/');
  if (parts.includes('..')) return false;
  // Paths inside a slot snapshot are relative to the slot directory and must not start with 1/ 2/ 3/ (avoids nesting on hydrate)
  if (parts.length > 1 && (parts[0] === '1' || parts[0] === '2' || parts[0] === '3')) return false;
  return true;
}

/**
 * Validate a single slot's save snapshot: {version:1, files:{relative path: base64}},
 * allowing only plain relative paths under the slot directory; absolute paths / traversal / non-base64 are rejected.
 */
export function validateSavePayload(payload) {
  if (payload.length > MAX_SAVE_BYTES) throw new ValidationError('save too large');

  let parsed;
  try {
    parsed = JSON.parse(utf8.decode(payload));
  } catch {
    throw new ValidationError('invalid json');
  }
  if (!isPlainObject(parsed) || parsed.version !== 1) {
    throw new ValidationError('unsupported save format');
  }

  const { files } = parsed;
  if (!isPlainObject(files) || Object.keys(files).length > MAX_FILES) {
    throw new ValidationError('invalid files map');
  }

  for (const [key, value] of Object.entries(files)) {
    if (
      typeof value !== 'string'
      || !isValidSavePath(key)
      || value.length > MAX_SAVE_BYTES
      || !BASE64_PATTERN.test(value)
    ) {
      throw new ValidationError('invalid save entry');
    }
  }
}
