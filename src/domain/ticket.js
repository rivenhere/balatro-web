import { ValidationError } from './errors.js';
import { cleanText, normalizeName, requireEmail } from './text.js';

export const MAX_TICKET_MESSAGE = 1000;
export const MAX_TICKET_REPLY = 2000;

/** Normalize a typed ticket lookup code: upper case, Crockford look-alikes, strip separators/spaces. */
export function normalizeTicketCode(value) {
  if (typeof value !== 'string') return '';
  return value.toUpperCase().replace(/[IL]/g, '1').replace(/O/g, '0').replace(/[^0-9A-Z]/g, '');
}

/** Normalize a player's ticket message; strips control characters, preserves newlines. */
export function ticketMessage(value) {
  const message = cleanText(value, MAX_TICKET_MESSAGE);
  if (!message) throw new ValidationError('message required');
  return message;
}

export function ticketReply(value) {
  const reply = cleanText(value, MAX_TICKET_REPLY);
  if (!reply) throw new ValidationError('reply required');
  return reply;
}

/** Sender label shown to the admin: account nickname, or a cleaned guest name/cid. */
export function ticketSender(value, fallback) {
  const text = cleanText(value, 40);
  if (!text) return fallback;
  try {
    return normalizeName(text);
  } catch {
    return fallback;
  }
}

export function ticketEmail(value) {
  const email = cleanText(value, 254);
  return email === '' ? null : requireEmail(email);
}
