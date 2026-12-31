import { UserProgressRepository } from '../../../application/ports/user-progress-repository.js';

/** SQLite implementation of the UserProgressRepository port (user_progress table). */
export class SqliteUserProgressRepository extends UserProgressRepository {
  constructor({ db }) {
    super();
    this.db = db;
    this.statements = {
      upsert: db.prepare(
        'INSERT INTO user_progress(uid, slot, payload, updated_at) VALUES(?,?,?,?) '
        + 'ON CONFLICT(uid, slot) DO UPDATE SET payload=excluded.payload, updated_at=excluded.updated_at',
      ),
      all: db.prepare(
        'SELECT u.nickname AS nickname, p.payload FROM user_progress p '
        + 'JOIN users u ON u.uid = p.uid ORDER BY p.updated_at ASC',
      ),
    };
  }

  put({ uid, slot, payload, updatedAt }) {
    this.statements.upsert.run(uid, slot, payload, updatedAt);
  }

  listAll() {
    return this.statements.all.all().map((row) => ({ nickname: row.nickname, payload: row.payload }));
  }
}
