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
 * 端口 SaveRepository 的 SQLite 实现：saves 表按槽位存 0..3 行，各自独立 ETag。
 * 打开旧版数据库（saves 只有 id=1 一行整份快照）时自动按槽位拆分迁移。
 */
export class SqliteSaveRepository extends SaveRepository {
  constructor({ db }) {
    super();
    this.db = db;
    this.migrateLegacy();
    this.statements = {
      read: db.connection.prepare('SELECT payload FROM saves WHERE slot = ?'),
      upsert: db.connection.prepare(
        'INSERT INTO saves(slot, etag, payload, updated_at) VALUES(?, ?, ?, ?) '
        + 'ON CONFLICT(slot) DO UPDATE SET etag=excluded.etag, payload=excluded.payload, '
        + 'updated_at=excluded.updated_at',
      ),
    };
  }

  /** 旧版单行整份快照 → 按槽位拆成多行（settings 等根文件归槽位 0，1/ 2/ 3/ 归各档案）。 */
  migrateLegacy() {
    const columns = this.db.connection.prepare('PRAGMA table_info(saves)').all().map((column) => column.name);
    if (!columns.includes('id')) return;

    const legacy = this.db.connection.prepare('SELECT payload, updated_at FROM saves WHERE id = 1').get();
    let buckets = null;
    if (legacy !== undefined) {
      try {
        const parsed = JSON.parse(Buffer.from(legacy.payload).toString('utf8'));
        if (parsed && parsed.files && typeof parsed.files === 'object') {
          buckets = partitionFiles(parsed.files);
        }
      } catch {
        buckets = null; // 旧数据损坏时放弃迁移，按空存档启动
      }
    }

    this.db.transaction(() => {
      this.db.connection.exec('DROP TABLE saves');
      this.db.connection.exec(CREATE_TABLE);
      if (buckets === null) return;
      const insert = this.db.connection.prepare(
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
    if (row === undefined) {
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
