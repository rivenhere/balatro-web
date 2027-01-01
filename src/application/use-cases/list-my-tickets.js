import { ticketDto } from './ticket-dto.js';

/** Use case: list the current account's (or guest device's) own tickets with unread count. */
export async function listMyTickets({ uid = null, cid = null, tickets }) {
  const rows = tickets.listMine(uid, uid ? null : cid);
  return {
    ok: true,
    tickets: rows.map(ticketDto),
    unread: rows.filter((t) => t.reply !== null && t.readAt === null).length,
  };
}
