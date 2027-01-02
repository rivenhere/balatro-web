import { UserProgressRepository } from '../../../application/ports/user-progress-repository.js';

/** SQLite implementation of the UserProgressRepository port (user_progress table). */
export class SqliteUserProgressRepository extends UserProgressRepository {
  constructor({ db }) {
    super();
    this.db = db;
    this.statements = {
      upsert: db.prepare(
        'INSERT INTO user_progress(uid, slot, payload, suspicious, updated_at) VALUES(?,?,?,?,?) '
        + 'ON CONFLICT(uid, slot) DO UPDATE SET payload=excluded.payload, suspicious=excluded.suspicious, updated_at=excluded.updated_at',
      ),
      all: db.prepare(
        'SELECT u.nickname AS nickname, p.uid, p.slot, p.payload, p.suspicious, p.updated_at FROM user_progress p '
        + 'LEFT JOIN users u ON u.uid = p.uid ORDER BY p.updated_at DESC',
      ),
      remove: db.prepare('DELETE FROM user_progress WHERE uid = ? AND slot = ?'),
    };
  }

  put({ uid, slot, payload, suspicious = 0, updatedAt }) {
    this.statements.upsert.run(uid, slot, payload, suspicious, updatedAt);
  }

  listAll() {
    return this.statements.all.all().map((row) => ({
      nickname: row.nickname,
      uid: row.uid,
      slot: row.slot,
      payload: row.payload,
      suspicious: Number(row.suspicious) === 1,
      updatedAt: row.updated_at,
    }));
  }

  remove(uid, slot) {
    this.statements.remove.run(uid, slot);
  }
}
