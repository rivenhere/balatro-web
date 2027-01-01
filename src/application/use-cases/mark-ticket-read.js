import { NotFoundError, UnauthorizedError } from '../../domain/errors.js';

/** Use case: mark one of the owner's replied tickets as seen (clears the red dot). */
export async function markTicketRead({ id, uid = null, cid = null, now, tickets }) {
  const ticket = tickets.findById(id);
  if (ticket === null) throw new NotFoundError();
  const owns = uid ? ticket.uid === uid : (ticket.uid === null && ticket.guestCid !== null && ticket.guestCid === cid);
  if (!owns) throw new UnauthorizedError();
  tickets.markRead({ id, readAt: now });
  return { ok: true };
}
