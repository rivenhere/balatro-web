import { NotFoundError } from '../../domain/errors.js';
import { ticketReply } from '../../domain/ticket.js';

/**
 * Use case: reply to a ticket from the admin panel. The reply is always saved locally;
 * when the ticket carries an email and SMTP is configured in the database settings,
 * a notification is also sent (transport errors are reported but never lose the reply).
 */
export async function adminReplyTicket({ input, now, tickets, mailer, logger }) {
  const id = typeof input?.id === 'string' ? input.id.trim() : '';
  const reply = ticketReply(input?.reply);
  const ticket = tickets.findById(id);
  if (ticket === null) throw new NotFoundError();

  tickets.setReply({ id, reply, repliedAt: now });

  let mailError = null;
  if (ticket.email && mailer && mailer.isConfigured()) {
    try {
      await mailer.send({
        to: ticket.email,
        subject: 'Balatro: reply to your feedback',
        text: `Your message:\n${ticket.message}\n\nReply:\n${reply}\n`,
      });
    } catch (error) {
      mailError = error?.message || 'mail failed';
      if (logger) logger.error(`ticket reply email failed: ${mailError}`);
    }
  }
  return { ok: true, mailError };
}
