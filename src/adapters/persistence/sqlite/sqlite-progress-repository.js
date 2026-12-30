import { ProgressRepository } from '../../../application/ports/progress-repository.js';

/** 端口 ProgressRepository 的 SQLite 实现。 */
export class SqliteProgressRepository extends ProgressRepository {
  constructor({ db }) {
    super();
    this.db = db;
    this.statements = {
      upsert: db.connection.prepare(
        'INSERT INTO progress(name, cid, payload, updated_at) VALUES(?,?,?,?) '
        + 'ON CONFLICT(name) DO UPDATE SET cid=excluded.cid, payload=excluded.payload, '
        + 'updated_at=excluded.updated_at',
      ),
      list: db.connection.prepare('SELECT payload FROM progress'),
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
}
