import { senderLabel, ticketDto } from './ticket-dto.js';

/** Use case: list the current account's (or guest device's) own tickets with unread count. */
export async function listMyTickets({ uid = null, cid = null, tickets, users }) {
  const rows = tickets.listMine(uid, uid ? null : cid);
  const accounts = users && uid ? new Map((await users.listAll()).map((a) => [a.uid, a.nickname])) : null;
  return {
    ok: true,
    tickets: rows.map((row) => {
      const dto = ticketDto(row);
      dto.name = senderLabel(row, accounts);
      return dto;
    }),
    unread: rows.filter((t) => t.reply !== null && t.readAt === null).length,
  };
}
