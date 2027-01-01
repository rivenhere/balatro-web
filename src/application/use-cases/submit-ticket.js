import { ticketEmail, ticketMessage, ticketSender } from '../../domain/ticket.js';
import { cleanText, isValidCid } from '../../domain/text.js';

/** Use case: submit an in-site feedback ticket (logged-in account or legacy guest device). */
export async function submitTicket({ input, uid = null, cid = null, now, tickets, settings, identity, users }) {
  const message = ticketMessage(input?.message);
  const emailEnabled = settings.get('ticket_email_enabled') === '1';
  const email = emailEnabled && input?.email ? ticketEmail(input.email) : null;
  const guestCid = uid ? null : (isValidCid(cid) ? cleanText(cid, 64) : null);
  // Logged-in accounts are identified by their account nickname, never by client input.
  let name = ticketSender(input?.name, uid ? 'Player' : (guestCid || 'Guest'));
  if (uid && users) {
    const account = await users.findByUid(uid);
    if (account) name = account.nickname;
  }

  const id = identity.createTicketId();
  tickets.create({ id, uid, guestCid, name, email, message, createdAt: now });
  return { ok: true, id };
}
