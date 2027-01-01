import { ValidationError } from '../../domain/errors.js';

/**
 * Use case: delete one board entry from the admin panel.
 *   kind    'runs' | 'progress'
 *   source  'account' (keyed by uid + slot) | 'guest' (keyed by display name)
 */
export async function adminDeleteScore({ input, runs, progress, userRuns, userProgress }) {
  const kind = input?.kind === 'progress' ? 'progress' : input?.kind === 'runs' ? 'runs' : null;
  const source = input?.source === 'guest' ? 'guest' : input?.source === 'account' ? 'account' : null;
  const slot = input?.slot;
  if (kind === null || source === null) throw new ValidationError('invalid target', 'invalid target');

  if (kind === 'runs' && source === 'account') {
    if (typeof input?.uid !== 'string' || input.uid === '' || !Number.isInteger(slot)) {
      throw new ValidationError('invalid target', 'invalid target');
    }
    userRuns.remove(input.uid, slot);
    return { ok: true };
  }
  if (kind === 'progress' && source === 'account') {
    if (typeof input?.uid !== 'string' || input.uid === '' || !Number.isInteger(slot)) {
      throw new ValidationError('invalid target', 'invalid target');
    }
    userProgress.remove(input.uid, slot);
    return { ok: true };
  }

  // guest rows are keyed by the board display name
  if (typeof input?.name !== 'string' || input.name === '') throw new ValidationError('invalid target', 'invalid target');
  if (kind === 'runs') runs.remove(input.name);
  else progress.remove(input.name);
  return { ok: true };
}
