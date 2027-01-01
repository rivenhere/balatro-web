import { UserSaveRepository } from '../../../application/ports/user-save-repository.js';
import { EMPTY_SAVE, revisionOf } from '../../../domain/entities/save-snapshot.js';

/** SQLite implementation of the UserSaveRepository port (user_saves table). */
export class SqliteUserSaveRepository extends UserSaveRepository {
  constructor({ db }) {
    super();
    this.db = db;
    this.statements = {
      read: db.prepare('SELECT payload, updated_at, device_id FROM user_saves WHERE uid = ? AND slot = ?'),
      upsert: db.prepare(
        'INSERT INTO user_saves(uid, slot, etag, payload, updated_at, device_id) VALUES(?,?,?,?,?,?) '
        + 'ON CONFLICT(uid, slot) DO UPDATE SET etag=excluded.etag, payload=excluded.payload, '
        + 'updated_at=excluded.updated_at, device_id=excluded.device_id',
      ),
    };
  }

  read(uid, slot) {
    const row = this.statements.read.get(uid, slot);
    if (row === null || row === undefined) {
      const payload = Buffer.from(EMPTY_SAVE);
      return { payload, revision: revisionOf(payload) };
    }
    const payload = Buffer.from(row.payload);
    return { payload, revision: revisionOf(payload), updatedAt: row.updated_at, deviceId: row.device_id };
  }

  write({ uid, slot, payload, revision, updatedAt, deviceId = null }) {
    this.db.transaction(() => {
      this.statements.upsert.run(uid, slot, revision, payload, updatedAt, deviceId);
    });
  }
}
