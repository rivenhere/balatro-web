import { ValidationError } from '../../domain/errors.js';
import { cleanText } from '../../domain/text.js';
import { normalizeTicketCode } from '../../domain/ticket.js';

/**
 * Use case: retrieve one feedback ticket and its admin reply with the lookup code shown at submission.
 * This lets a logged-out player read the reply without an account or email: the 75-bit code is the
 * bearer credential, while the login username of account tickets is only a mistype safety check.
 * Returns no email, uid or guest cid so a code cannot be used to harvest personal data.
 */
export async function viewTicketByCode({ input, now, tickets, users, identity }) {
  const code = normalizeTicketCode(input?.code);
  const username = cleanText(input?.username, 20);
  if (!code.startsWith('TK') || code.length !== 17) {
    throw new ValidationError('invalid ticket code', 'invalid ticket code');
  }

  const ticket = tickets.findByCodeHash(identity.hashToken(code));
  if (ticket === null) throw new ValidationError('invalid ticket code', 'invalid ticket code');

  let name = ticket.name;
  if (ticket.uid !== null && ticket.uid !== undefined) {
    const account = users?.findByUid(ticket.uid);
    if (!account || !username || account.username.toLowerCase() !== username.toLowerCase()) {
      throw new ValidationError('invalid ticket code', 'invalid ticket code');
    }
    name = account.nickname;
  }

  if (ticket.reply !== null && ticket.reply !== undefined) {
    tickets.markRead({ id: ticket.id, readAt: now });
  }

  return {
    ok: true,
    ticket: {
      id: ticket.id,
      name,
      message: ticket.message,
      reply: ticket.reply ?? null,
      created_at: ticket.createdAt,
      replied_at: ticket.repliedAt ?? null,
      has_uid: ticket.uid !== null && ticket.uid !== undefined,
    },
  };
}
