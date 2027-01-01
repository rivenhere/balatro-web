/** Shared ticket DTO for player and admin views. */
export function ticketDto(ticket) {
  return {
    id: ticket.id,
    uid: ticket.uid ?? null,
    name: ticket.name,
    email: ticket.email,
    message: ticket.message,
    reply: ticket.reply,
    created_at: ticket.createdAt,
    replied_at: ticket.repliedAt,
    read_at: ticket.readAt,
    unread: ticket.reply !== null && ticket.readAt === null,
  };
}

/**
 * Resolve the sender label for display against the live account table:
 *   - an existing account shows its current nickname;
 *   - a deleted account has no nickname any more (nicknames are unique and get released, so
 *     showing the old one would be misleading) — only the original uid identifies the ticket;
 *   - guest tickets (no uid) keep the sender label stored at submission.
 * `accounts` is a Map(uid → nickname); when omitted the stored label is returned as-is.
 */
export function senderLabel(ticket, accounts) {
  if (ticket.uid === null || ticket.uid === undefined || !accounts) return ticket.name;
  return accounts.get(ticket.uid) ?? null;
}
