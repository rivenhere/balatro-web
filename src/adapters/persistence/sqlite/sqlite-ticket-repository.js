import { TicketRepository } from '../../../application/ports/ticket-repository.js';

const COLUMNS = 'id, uid, guest_cid, name, email, message, code_hash, reply, created_at, replied_at, read_at';

function toDomain(row) {
  if (!row) return null;
  return {
    id: row.id,
    uid: row.uid || null,
    guestCid: row.guest_cid || null,
    name: row.name,
    email: row.email || null,
    message: row.message,
    reply: row.reply || null,
    createdAt: row.created_at,
    repliedAt: row.replied_at || null,
    readAt: row.read_at || null,
  };
}

/** SQLite implementation of the TicketRepository port. */
export class SqliteTicketRepository extends TicketRepository {
  constructor({ db }) {
    super();
    this.db = db;
    this.statements = {
      insert: db.prepare(
        `INSERT INTO tickets(${COLUMNS}) VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
      ),
      byId: db.prepare(`SELECT ${COLUMNS} FROM tickets WHERE id = ?`),
      byCodeHash: db.prepare(`SELECT ${COLUMNS} FROM tickets WHERE code_hash = ?`),
      mine: db.prepare(`SELECT ${COLUMNS} FROM tickets WHERE uid = ? OR (uid IS NULL AND guest_cid = ?) ORDER BY created_at DESC`),
      all: db.prepare(`SELECT ${COLUMNS} FROM tickets ORDER BY created_at DESC`),
      setReply: db.prepare('UPDATE tickets SET reply = ?, replied_at = ?, read_at = NULL WHERE id = ?'),
      markRead: db.prepare('UPDATE tickets SET read_at = ? WHERE id = ?'),
      countUnread: db.prepare('SELECT COUNT(*) AS n FROM tickets WHERE reply IS NOT NULL AND read_at IS NULL AND (uid = ? OR (uid IS NULL AND guest_cid = ?))'),
      delete: db.prepare('DELETE FROM tickets WHERE id = ?'),
    };
  }

  create(ticket) {
    this.statements.insert.run(
      ticket.id,
      ticket.uid,
      ticket.guestCid,
      ticket.name,
      ticket.email,
      ticket.message,
      ticket.codeHash ?? null,
      null,
      ticket.createdAt,
      null,
      null,
    );
    return ticket.id;
  }

  findById(id) {
    return toDomain(this.statements.byId.get(id));
  }

  findByCodeHash(codeHash) {
    return toDomain(this.statements.byCodeHash.get(codeHash));
  }

  listMine(uid, guestCid) {
    return this.statements.mine.all(uid ?? '', guestCid ?? '').map(toDomain);
  }

  listAll() {
    return this.statements.all.all().map(toDomain);
  }

  setReply({ id, reply, repliedAt }) {
    this.statements.setReply.run(reply, repliedAt, id);
  }

  markRead({ id, readAt }) {
    this.statements.markRead.run(readAt, id);
  }

  countUnread(uid, guestCid) {
    return Number(this.statements.countUnread.get(uid ?? '', guestCid ?? '').n);
  }

  delete(id) {
    this.statements.delete.run(id);
  }
}
