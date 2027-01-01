import { ProgressRepository } from '../../../application/ports/progress-repository.js';

/** SQLite implementation of the ProgressRepository port. */
export class SqliteProgressRepository extends ProgressRepository {
  constructor({ db }) {
    super();
    this.db = db;
    this.statements = {
      upsert: db.prepare(
        'INSERT INTO progress(name, cid, payload, updated_at) VALUES(?,?,?,?) '
        + 'ON CONFLICT(name) DO UPDATE SET cid=excluded.cid, payload=excluded.payload, '
        + 'updated_at=excluded.updated_at',
      ),
      list: db.prepare('SELECT payload FROM progress'),
      all: db.prepare('SELECT name, cid, payload, updated_at FROM progress ORDER BY updated_at DESC'),
      remove: db.prepare('DELETE FROM progress WHERE name = ?'),
    };
  }

  upsert(record) {
    this.db.transaction(() => {
      this.statements.upsert.run(record.name, record.cid, record.payload, record.updatedAt);
    });
  }

  listPayloads() {
    return this.statements.list.all().map((row) => row.payload);
  }

  listAll() {
    return this.statements.all.all().map((row) => ({
      name: row.name,
      cid: row.cid,
      payload: row.payload,
      updatedAt: row.updated_at,
    }));
  }

  remove(name) {
    this.statements.remove.run(name);
  }
}
