import { NotFoundError } from '../../domain/errors.js';

/** Use case: delete a ticket from the admin panel. */
export async function adminDeleteTicket({ id, tickets }) {
  if (tickets.findById(id) === null) throw new NotFoundError();
  tickets.delete(id);
  return { ok: true };
}
