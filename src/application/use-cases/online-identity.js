import { UnauthorizedError } from '../../domain/errors.js';
import { isValidCid } from '../../domain/text.js';

/**
 * Return the online cloud ID bound to the account, binding one on first use.
 * The browser's existing cloud ID is adopted when it is valid and not bound elsewhere, so scores
 * uploaded before the account existed stay with the player; otherwise a fresh ID is generated.
 */
export function ensureOnlineCid({ uid, candidateCid, now, users, identity }) {
  const user = users.findByUid(uid);
  if (!user) throw new UnauthorizedError('unauthorized');
  if (user.onlineCid) return user.onlineCid;

  const candidate = typeof candidateCid === 'string' ? candidateCid.trim() : '';
  let cid = '';
  if (isValidCid(candidate) && users.findByOnlineCid(candidate) === null) {
    cid = candidate;
  } else {
    do {
      cid = identity.createOnlineCid();
    } while (users.findByOnlineCid(cid) !== null);
  }
  users.setOnlineCid({ uid, onlineCid: cid, updatedAt: now });
  return cid;
}

/** Use case: bind the browser's cloud ID (or a fresh one) to the logged-in account. */
export async function bindOnlineCid({ uid, input, now, users, identity }) {
  if (!uid) throw new UnauthorizedError('unauthorized');
  ensureOnlineCid({ uid, candidateCid: input?.cid, now, users, identity });
  return { ok: true };
}
