import { SessionRepository } from '../../../application/ports/session-repository.js';

/** SQLite implementation of the SessionRepository port (sessions table). */
export class SqliteSessionRepository extends SessionRepository {
  constructor({ db }) {
    super();
    this.db = db;
    this.statements = {
      insert: db.prepare(
        'INSERT INTO sessions(token_hash, uid, created_at, last_seen) VALUES(?,?,?,?)',
      ),
      byToken: db.prepare('SELECT token_hash, uid, created_at, last_seen FROM sessions WHERE token_hash = ?'),
      delete: db.prepare('DELETE FROM sessions WHERE token_hash = ?'),
      deleteByUid: db.prepare('DELETE FROM sessions WHERE uid = ?'),
      touch: db.prepare('UPDATE sessions SET last_seen = ? WHERE token_hash = ?'),
    };
  }

  create(session) {
    this.statements.insert.run(session.tokenHash, session.uid, session.createdAt, session.lastSeen);
  }

  findByTokenHash(tokenHash) {
    const row = this.statements.byToken.get(tokenHash);
    return row ? { tokenHash: row.token_hash, uid: row.uid, createdAt: row.created_at, lastSeen: row.last_seen } : null;
  }

  delete(tokenHash) {
    this.statements.delete.run(tokenHash);
  }

  deleteByUid(uid) {
    this.statements.deleteByUid.run(uid);
  }

  touch(tokenHash, lastSeen) {
    this.statements.touch.run(lastSeen, tokenHash);
  }
}
