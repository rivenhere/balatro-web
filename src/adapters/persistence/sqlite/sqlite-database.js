import { Database } from 'bun:sqlite';

import { PERMISSIONS } from '../../../domain/roles.js';
import { isValidUsername } from '../../../domain/username.js';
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
    // Recovery-code accounts from early v1 have no password and cannot be retained:
    // add password columns, drop those legacy accounts and their owned data, then rebuild the
    // table without the old NOT NULL crypto columns so new password registrations work.
    if (userColumns.includes('recovery_hash')) {
      if (!userColumns.includes('pass_salt')) {
        this.connection.exec("ALTER TABLE users ADD COLUMN pass_salt TEXT NOT NULL DEFAULT ''");
        this.connection.exec("ALTER TABLE users ADD COLUMN pass_hash TEXT NOT NULL DEFAULT ''");
      }
      this.transaction(() => {
        const legacy = this.prepare("SELECT uid FROM users WHERE pass_hash = ''").all();
        for (const row of legacy) {
          this.prepare('DELETE FROM sessions WHERE uid = ?').run(row.uid);
          this.prepare('DELETE FROM user_runs WHERE uid = ?').run(row.uid);
          this.prepare('DELETE FROM user_progress WHERE uid = ?').run(row.uid);
          this.prepare('DELETE FROM user_saves WHERE uid = ?').run(row.uid);
          this.prepare('DELETE FROM users WHERE uid = ?').run(row.uid);
        }
        this.connection.exec(`
          CREATE TABLE users_pw (
            uid TEXT PRIMARY KEY,
            nickname TEXT NOT NULL UNIQUE,
            email TEXT UNIQUE,
            is_admin INTEGER NOT NULL DEFAULT 0,
            pass_salt TEXT NOT NULL,
            pass_hash TEXT NOT NULL,
            purge_at TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
          );
          INSERT INTO users_pw(uid, nickname, email, is_admin, pass_salt, pass_hash, purge_at, created_at, updated_at)
            SELECT uid, nickname, email, is_admin, pass_salt, pass_hash, purge_at, created_at, updated_at FROM users;
          DROP TABLE users;
          ALTER TABLE users_pw RENAME TO users;
        `);
      });
    }
    // Save slot metadata: which device wrote this slot last (conflict UI display).
    const saveColumns = this.prepare('PRAGMA table_info(user_saves)').all().map((col) => col.name);
    if (!saveColumns.includes('device_id')) {
      this.connection.exec('ALTER TABLE user_saves ADD COLUMN device_id TEXT');
    }
    // Progress consistency flag: full discovery with no real play record (admin review only).
    const progressColumns = this.prepare('PRAGMA table_info(user_progress)').all().map((col) => col.name);
    if (!progressColumns.includes('suspicious')) {
      this.connection.exec('ALTER TABLE user_progress ADD COLUMN suspicious INTEGER NOT NULL DEFAULT 0');
    }
    // Columns added for account rename cooldown and the linked online cloud ID.
    const columns = this.prepare('PRAGMA table_info(users)').all().map((col) => col.name);
    if (!columns.includes('last_rename_at')) {
      this.connection.exec('ALTER TABLE users ADD COLUMN last_rename_at TEXT');
    }
    if (!columns.includes('online_cid')) {
      this.connection.exec('ALTER TABLE users ADD COLUMN online_cid TEXT');
    }
    if (!columns.includes('locked_at')) {
      this.connection.exec('ALTER TABLE users ADD COLUMN locked_at TEXT');
    }
    // Role model (owner / co-admin with permissions / player): older databases only had is_admin.
    // Legacy admins become co-admins with the full permission set; the earliest one becomes the owner.
    if (!columns.includes('role')) {
      this.connection.exec("ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'player'");
      this.connection.exec('ALTER TABLE users ADD COLUMN permissions TEXT');
      this.transaction(() => {
        this.connection.exec("UPDATE users SET role = 'admin' WHERE is_admin = 1");
        this.connection.exec(
          "UPDATE users SET role = 'owner' WHERE uid = (SELECT uid FROM users WHERE role = 'admin' ORDER BY created_at ASC, uid ASC LIMIT 1)",
        );
        this.prepare("UPDATE users SET permissions = ? WHERE role = 'admin'").run(JSON.stringify(PERMISSIONS));
      });
    } else if (!columns.includes('permissions')) {
      this.connection.exec('ALTER TABLE users ADD COLUMN permissions TEXT');
    }
    // Login handle separated from the display nickname. Databases from before this split get the
    // column added and backfilled: the nickname is reused when it is a valid username, otherwise a
    // stable handle is derived from the uid (dots/dashes stripped).
    if (!columns.includes('username')) {
      this.connection.exec('ALTER TABLE users ADD COLUMN username TEXT COLLATE NOCASE');
      const taken = (candidate) => this.prepare('SELECT 1 FROM users WHERE username = ? COLLATE NOCASE').get(candidate) !== null;
      const rows = this.prepare('SELECT uid, nickname FROM users WHERE username IS NULL').all();
      for (const row of rows) {
        const nick = typeof row.nickname === 'string' ? row.nickname.trim() : '';
        let candidate = isValidUsername(nick) ? nick : '';
        if (!candidate || taken(candidate)) {
          const stem = 'user_' + String(row.uid).replace(/[^A-Za-z0-9_]/g, '').slice(0, 12);
          candidate = stem;
          let n = 1;
          while (taken(candidate)) {
            n += 1;
            candidate = `${stem.slice(0, 20 - String(n).length)}${n}`;
          }
        }
        this.prepare('UPDATE users SET username = ? WHERE uid = ?').run(candidate, row.uid);
      }
    }
    // The public online leaderboard address is now a fixed deployment constant: drop the legacy
    // editable URL row so it can never be resurrected from an old database.
    // Obsolete online-board rows: the address is a fixed constant and the switch is a CLI flag.
    this.prepare("DELETE FROM settings WHERE key IN ('online_api_base', 'online_board_enabled')").run();
    this.connection.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username ON users(username COLLATE NOCASE)');
    this.connection.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email ON users(email) WHERE email IS NOT NULL');
    this.connection.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_online_cid ON users(online_cid) WHERE online_cid IS NOT NULL');
    // Self-service email password reset codes (created on demand when SMTP is configured).
    this.connection.exec(`CREATE TABLE IF NOT EXISTS password_resets (
      code_hash TEXT PRIMARY KEY,
      uid TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    )`);
    this.connection.exec('CREATE INDEX IF NOT EXISTS idx_password_resets_uid ON password_resets(uid)');
    // Anonymous ticket lookup codes: legacy tickets have no code and remain readable by their owner.
    const ticketColumns = this.prepare('PRAGMA table_info(tickets)').all().map((col) => col.name);
    if (!ticketColumns.includes('code_hash')) {
      this.connection.exec('ALTER TABLE tickets ADD COLUMN code_hash TEXT');
    }
    this.connection.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_tickets_code_hash ON tickets(code_hash) WHERE code_hash IS NOT NULL');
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
