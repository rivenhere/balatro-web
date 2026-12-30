import { SaveRepository } from '../../../application/ports/save-repository.js';
import {
  EMPTY_SAVE,
  SAVE_SLOTS,
  canonicalSave,
  partitionFiles,
  revisionOf,
} from '../../../domain/entities/save-snapshot.js';

const CREATE_TABLE = `CREATE TABLE saves (
  slot INTEGER PRIMARY KEY CHECK (slot BETWEEN 0 AND 3),
  etag TEXT NOT NULL,
  payload BLOB NOT NULL,
  updated_at TEXT NOT NULL
)`;

/**
 * SQLite implementation of the SaveRepository port: the saves table stores rows 0..3 per slot, each with its own ETag.
 * Opening a legacy database (saves has only one id=1 row with the whole snapshot) migrates it by splitting into slots.
 */
export class SqliteSaveRepository extends SaveRepository {
  constructor({ db }) {
    super();
    this.db = db;
    this.migrateLegacy();
    this.statements = {
      read: db.prepare('SELECT payload FROM saves WHERE slot = ?'),
      upsert: db.prepare(
        'INSERT INTO saves(slot, etag, payload, updated_at) VALUES(?, ?, ?, ?) '
        + 'ON CONFLICT(slot) DO UPDATE SET etag=excluded.etag, payload=excluded.payload, '
        + 'updated_at=excluded.updated_at',
      ),
    };
  }

  /** Legacy single-row whole snapshot → multiple rows per slot (root files like settings go to slot 0; 1/ 2/ 3/ go to each profile). */
  migrateLegacy() {
    const columns = this.db.prepare('PRAGMA table_info(saves)').all().map((column) => column.name);
    if (!columns.includes('id')) return;

    const legacy = this.db.prepare('SELECT payload, updated_at FROM saves WHERE id = 1').get();
    let buckets = null;
    if (legacy !== null && legacy !== undefined) {
      try {
        const parsed = JSON.parse(Buffer.from(legacy.payload).toString('utf8'));
        if (parsed && parsed.files && typeof parsed.files === 'object') {
          buckets = partitionFiles(parsed.files);
        }
      } catch {
        buckets = null; // Abandon migration if legacy data is corrupt; start with empty saves
      }
    }

    this.db.transaction(() => {
      this.db.connection.exec('DROP TABLE saves');
      this.db.connection.exec(CREATE_TABLE);
      if (buckets === null) return;
      const insert = this.db.prepare(
        'INSERT INTO saves(slot, etag, payload, updated_at) VALUES(?, ?, ?, ?)',
      );
      for (const slot of SAVE_SLOTS) {
        const files = buckets[slot];
        if (Object.keys(files).length === 0) continue;
        const payload = canonicalSave(files);
        insert.run(slot, revisionOf(payload), payload, legacy.updated_at);
      }
    });
  }

  read(slot) {
    const row = this.statements.read.get(slot);
    if (row === null || row === undefined) {
      const payload = Buffer.from(EMPTY_SAVE);
      return { payload, revision: revisionOf(payload) };
    }
    const payload = Buffer.from(row.payload);
    return { payload, revision: revisionOf(payload) };
  }

  write({ slot, payload, revision, updatedAt }) {
    this.db.transaction(() => {
      this.statements.upsert.run(slot, revision, payload, updatedAt);
    });
  }
}
