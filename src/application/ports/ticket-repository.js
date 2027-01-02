/** Port: in-site feedback tickets (SQLite `tickets` table). */
export class TicketRepository {
  /** Create a ticket { id, uid, guestCid, name, email, message, codeHash, createdAt }. */
  create(_ticket) {
    throw new Error('TicketRepository.create is not implemented');
  }

  /** Tickets owned by an account (uid) or guest device (guestCid), newest first. */
  listMine(_uid, _guestCid) {
    throw new Error('TicketRepository.listMine is not implemented');
  }

  /** Every ticket, newest first (admin panel). */
  listAll() {
    throw new Error('TicketRepository.listAll is not implemented');
  }

  findById(_id) {
    throw new Error('TicketRepository.findById is not implemented');
  }

  /** Look up a ticket by SHA256 of its anonymous lookup code. */
  findByCodeHash(_codeHash) {
    throw new Error('TicketRepository.findByCodeHash is not implemented');
  }

  /** Save the admin reply: { id, reply, repliedAt }. */
  setReply(_change) {
    throw new Error('TicketRepository.setReply is not implemented');
  }

  /** Mark a replied ticket as seen by its owner: { id, readAt }. */
  markRead(_change) {
    throw new Error('TicketRepository.markRead is not implemented');
  }

  /** Number of replied-but-unread tickets for an account or guest device. */
  countUnread(_uid, _guestCid) {
    throw new Error('TicketRepository.countUnread is not implemented');
  }

  delete(_id) {
    throw new Error('TicketRepository.delete is not implemented');
  }
}
