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
