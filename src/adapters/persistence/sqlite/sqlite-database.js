import { DatabaseSync } from 'node:sqlite';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS runs (
  name TEXT PRIMARY KEY,
  cid TEXT NOT NULL DEFAULT '',
  score REAL NOT NULL,
  ante INTEGER NOT NULL DEFAULT 0,
  dollars INTEGER NOT NULL DEFAULT 0,
  rounds INTEGER NOT NULL DEFAULT 0,
  deck TEXT NOT NULL DEFAULT '',
  win INTEGER NOT NULL DEFAULT 0,
  date TEXT NOT NULL DEFAULT '',
  slot INTEGER NOT NULL DEFAULT 0,
  profile_name TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS progress (
  name TEXT PRIMARY KEY,
  cid TEXT NOT NULL DEFAULT '',
  payload TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS saves (
  slot INTEGER PRIMARY KEY CHECK (slot BETWEEN 0 AND 3),
  etag TEXT NOT NULL,
  payload BLOB NOT NULL,
  updated_at TEXT NOT NULL
);
`;

/**
 * SQLite 连接封装（基础设施细节）：WAL 模式 + 单文件数据库 + 同步事务助手。
 * 使用 Node 内置 node:sqlite，零第三方依赖。
 */
export class SqliteDatabase {
  constructor(filePath) {
    this.connection = new DatabaseSync(filePath);
    this.connection.exec('PRAGMA journal_mode = WAL');
    this.connection.exec('PRAGMA busy_timeout = 5000');
    this.connection.exec(SCHEMA);
  }

  /** 在 IMMEDIATE 事务中同步执行 fn，异常时回滚并继续抛出。 */
  transaction(fn) {
    this.connection.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.connection.exec('COMMIT');
      return result;
    } catch (error) {
      try {
        this.connection.exec('ROLLBACK');
      } catch {
        // 回滚失败时保留原始异常
      }
      throw error;
    }
  }

  close() {
    this.connection.close();
  }
}
