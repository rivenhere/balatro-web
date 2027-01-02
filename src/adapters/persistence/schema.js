// SQLite schema for the local server database (single file balatro.db).
export const SCHEMA = `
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
-- ---------- v1 accounts ----------
-- Local account: username (login handle, chosen at registration, only admins may change it) +
-- nickname (unique display name, player-changeable) + optional email + password (PBKDF2-SHA256 salt + hash);
-- login opens a session. Recovery codes belong to the online leaderboard, never to this local server.
-- purge_at marks a pending account deletion (grace period).
CREATE TABLE IF NOT EXISTS users (
  uid TEXT PRIMARY KEY,
  username TEXT NOT NULL COLLATE NOCASE,
  nickname TEXT NOT NULL UNIQUE,
  email TEXT UNIQUE,
  -- The first registered account becomes the admin (bootstrap); 0 = regular player
  is_admin INTEGER NOT NULL DEFAULT 0,
  -- Role model: 'owner' (site owner / main admin, exactly one), 'admin' (co-admin), 'player' (default)
  role TEXT NOT NULL DEFAULT 'player',
  -- JSON array of admin-panel permission keys (only used for role = 'admin'; the owner has all)
  permissions TEXT,
  pass_salt TEXT NOT NULL,
  pass_hash TEXT NOT NULL,
  purge_at TEXT,
  -- Last self-service nickname change (ISO time) for the rename cooldown
  last_rename_at TEXT,
  -- Cloud ID bound to this account on the official online leaderboard (nullable; unique when set)
  online_cid TEXT,
  -- Admin lock (ISO time): a locked account cannot log in (existing sessions are dropped)
  locked_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  uid TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_seen TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_uid ON sessions(uid);
-- One-time registration invite codes (used when REG_MODE=invite; issued by the admin panel)
CREATE TABLE IF NOT EXISTS invites (
  code TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  used_by TEXT,
  used_at TEXT
);
-- Account-owned board data, keyed by (uid, slot)
CREATE TABLE IF NOT EXISTS user_runs (
  uid TEXT NOT NULL,
  slot INTEGER NOT NULL CHECK (slot BETWEEN 1 AND 3),
  score REAL NOT NULL,
  ante INTEGER NOT NULL DEFAULT 0,
  dollars INTEGER NOT NULL DEFAULT 0,
  rounds INTEGER NOT NULL DEFAULT 0,
  deck TEXT NOT NULL DEFAULT '',
  win INTEGER NOT NULL DEFAULT 0,
  date TEXT NOT NULL DEFAULT '',
  profile_name TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL,
  PRIMARY KEY (uid, slot)
);
CREATE TABLE IF NOT EXISTS user_progress (
  uid TEXT NOT NULL,
  slot INTEGER NOT NULL CHECK (slot BETWEEN 1 AND 3),
  payload TEXT NOT NULL,
  suspicious INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (uid, slot)
);
CREATE TABLE IF NOT EXISTS user_saves (
  uid TEXT NOT NULL,
  slot INTEGER NOT NULL CHECK (slot BETWEEN 0 AND 3),
  etag TEXT NOT NULL,
  payload BLOB NOT NULL,
  updated_at TEXT NOT NULL,
  device_id TEXT,
  PRIMARY KEY (uid, slot)
);
-- ---------- v1 settings & tickets ----------
-- All application settings are stored here (no environment variables for business config).
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
-- In-site feedback: players submit tickets, admins reply in the panel, unread replies badge the UI.
-- uid identifies account owners; guest_cid identifies anonymous owners via their device cid.
-- code_hash is SHA256 of the one-time-shown lookup code for anonymous reply retrieval (nullable for legacy rows).
CREATE TABLE IF NOT EXISTS tickets (
  id TEXT PRIMARY KEY,
  uid TEXT,
  guest_cid TEXT,
  name TEXT NOT NULL,
  email TEXT,
  message TEXT NOT NULL,
  code_hash TEXT,
  reply TEXT,
  created_at TEXT NOT NULL,
  replied_at TEXT,
  read_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_tickets_uid ON tickets(uid);
CREATE INDEX IF NOT EXISTS idx_tickets_guest_cid ON tickets(guest_cid);
CREATE UNIQUE INDEX IF NOT EXISTS idx_tickets_code_hash ON tickets(code_hash) WHERE code_hash IS NOT NULL;
-- One-time email password-reset codes (SHA256 of the normalized code; never stored in the clear)
CREATE TABLE IF NOT EXISTS password_resets (
  code_hash TEXT PRIMARY KEY,
  uid TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_password_resets_uid ON password_resets(uid);
`;
