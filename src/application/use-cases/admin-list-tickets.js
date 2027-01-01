import { ticketDto } from './ticket-dto.js';

/** Use case: list all tickets for the admin panel (pending replies first). */
export async function adminListTickets({ tickets }) {
  const rows = tickets.listAll();
  return {
    ok: true,
    tickets: rows.map(ticketDto),
    pending: rows.filter((t) => t.reply === null).length,
  };
}
