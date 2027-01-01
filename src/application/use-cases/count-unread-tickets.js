/** Use case: lightweight unread-reply count for the badge. */
export async function countUnreadTickets({ uid = null, cid = null, tickets }) {
  return { ok: true, unread: tickets.countUnread(uid, uid ? null : cid) };
}
