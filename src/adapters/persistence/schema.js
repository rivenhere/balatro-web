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
`;
