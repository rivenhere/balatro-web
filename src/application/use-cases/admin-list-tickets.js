import { senderLabel, ticketDto } from './ticket-dto.js';

/** Use case: list all tickets for the admin panel (pending replies first). */
export async function adminListTickets({ tickets, users }) {
  const rows = tickets.listAll();
  const accounts = users
    ? new Map((await users.listAll()).map((account) => [account.uid, account.nickname]))
    : null;
  return {
    ok: true,
    tickets: rows.map((row) => {
      const dto = ticketDto(row);
      dto.name = senderLabel(row, accounts);
      return dto;
    }),
    pending: rows.filter((t) => t.reply === null).length,
  };
}
