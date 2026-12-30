import { ValidationError } from '../errors.js';
import { cleanText, isPlainObject, toInteger } from '../text.js';

export const MAX_NAME_LENGTH = 32;
export const PROGRESS_KEYS = Object.freeze([
  'discovered',
  'challenges',
  'joker_stickers',
  'deck_stakes',
]);

function cleanProgressPart(part) {
  const source = isPlainObject(part) ? part : {};
  return {
    h: Math.max(0, toInteger(source.h)),
    o: Math.max(0, toInteger(source.o)),
  };
}

/**
 * Progress snapshot input → record to store (whitelist-clean {h, o} for the four dimensions, drop all other fields).
 */
export function parseProgressInput(data, nowIso) {
  const name = cleanText(data.name, MAX_NAME_LENGTH);
  if (!name) throw new ValidationError('name required');
  if (!isPlainObject(data.progress)) throw new ValidationError('progress required');

  const progress = {};
  for (const key of PROGRESS_KEYS) progress[key] = cleanProgressPart(data.progress[key]);

  const entry = {
    name,
    progress,
    synced_at: cleanText(data.synced_at, 32) || nowIso,
  };

  return Object.freeze({
    name,
    cid: cleanText(data.cid, 64),
    payload: JSON.stringify(entry),
    updatedAt: nowIso,
  });
}

/**
 * Stored progress snapshot JSON → board entry (with completion pct); return null for unparseable records.
 */
export function buildProgressEntry(rawPayload) {
  let entry;
  try {
    entry = JSON.parse(rawPayload);
  } catch {
    return null;
  }
  if (!isPlainObject(entry) || !isPlainObject(entry.progress)) return null;

  let got = 0;
  let total = 0;
  for (const key of PROGRESS_KEYS) {
    const part = isPlainObject(entry.progress[key]) ? entry.progress[key] : {};
    got += Math.max(0, toInteger(part.h));
    total += Math.max(0, toInteger(part.o));
  }
  entry.pct = total > 0 ? (100 * got) / total : 0;
  return entry;
}

/** Progress board order: completion descending, ties by name ascending. */
export function compareProgressEntries(a, b) {
  if (b.pct !== a.pct) return b.pct - a.pct;
  const nameA = String(a.name ?? '');
  const nameB = String(b.name ?? '');
  if (nameA < nameB) return -1;
  if (nameA > nameB) return 1;
  return 0;
}
