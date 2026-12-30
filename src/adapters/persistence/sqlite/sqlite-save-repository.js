import { SaveRepository } from '../../../application/ports/save-repository.js';
import {
  EMPTY_SAVE,
  revisionOf,
} from '../../../domain/entities/save-snapshot.js';

/** 端口 SaveRepository 的 SQLite 实现（saves 表固定只有 id=1 一行）。 */
export class SqliteSaveRepository extends SaveRepository {
  constructor({ db }) {
    super();
    this.db = db;
    this.statements = {
      read: db.connection.prepare('SELECT payload FROM saves WHERE id = 1'),
      upsert: db.connection.prepare(
        'INSERT INTO saves(id, etag, payload, updated_at) VALUES(1, ?, ?, ?) '
        + 'ON CONFLICT(id) DO UPDATE SET etag=excluded.etag, payload=excluded.payload, '
        + 'updated_at=excluded.updated_at',
      ),
    };
  }

  read() {
    const row = this.statements.read.get();
    if (row === undefined) {
      const payload = Buffer.from(EMPTY_SAVE);
      return { payload, revision: revisionOf(payload) };
    }
    const payload = Buffer.from(row.payload);
    return { payload, revision: revisionOf(payload) };
  }

  write({ payload, revision, updatedAt }) {
    this.db.transaction(() => {
      this.statements.upsert.run(revision, payload, updatedAt);
    });
  }
}
