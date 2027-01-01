import { ValidationError } from '../../domain/errors.js';

/**
 * Use case: delete one account board entry from the admin panel.
 *   kind  'runs' | 'progress', keyed by uid + slot
 */
export async function adminDeleteScore({ input, userRuns, userProgress }) {
  const kind = input?.kind === 'progress' ? 'progress' : input?.kind === 'runs' ? 'runs' : null;
  const uid = input?.uid;
  const slot = input?.slot;
  if (kind === null || typeof uid !== 'string' || uid === '' || !Number.isInteger(slot)) {
    throw new ValidationError('invalid target', 'invalid target');
  }

  if (kind === 'runs') userRuns.remove(uid, slot);
  else userProgress.remove(uid, slot);
  return { ok: true };
}
