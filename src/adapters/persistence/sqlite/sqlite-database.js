import { Database } from 'bun:sqlite';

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
 * SQLite connection wrapper (infrastructure detail): WAL mode + single-file database + synchronous transaction helper.
 * Uses Bun's built-in bun:sqlite, zero third-party dependencies.
 */
export class SqliteDatabase {
  constructor(filePath) {
    this.connection = new Database(filePath);
    this.statements = new Set();
    this.connection.exec('PRAGMA journal_mode = WAL');
    this.connection.exec('PRAGMA busy_timeout = 5000');
    this.connection.exec(SCHEMA);
  }

  /**
   * Prepare and track statements, finalizing all of them in close().
   * On Windows, Bun keeps WAL/SHM file handles after db.close() if statements are not finalized.
   */
  prepare(sql) {
    const statement = this.connection.prepare(sql);
    this.statements.add(statement);
    return statement;
  }

  /** Run fn synchronously inside an IMMEDIATE transaction; roll back and rethrow on error. */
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
        // Keep the original error if rollback fails
      }
      throw error;
    }
  }

  close() {
    for (const statement of this.statements) {
      try {
        statement.finalize();
      } catch {
        // Ignore statements already finalized
      }
    }
    this.statements.clear();
    this.connection.close();
  }
}
