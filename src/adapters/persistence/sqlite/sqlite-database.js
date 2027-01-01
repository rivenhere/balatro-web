import { Database } from 'bun:sqlite';

import { SCHEMA } from '../schema.js';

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
    this.migrate();
  }

  /**
   * Column migrations for databases created before the current schema (CREATE TABLE IF NOT EXISTS
   * never touches existing tables). Each step is idempotent and checked via PRAGMA table_info.
   */
  migrate() {
    const userColumns = this.prepare('PRAGMA table_info(users)').all().map((col) => col.name);
    if (!userColumns.includes('is_admin')) {
      this.connection.exec('ALTER TABLE users ADD COLUMN is_admin INTEGER NOT NULL DEFAULT 0');
    }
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
