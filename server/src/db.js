// SQLite storage using Node's built-in driver (node:sqlite). No database server needed.
const fs = require("node:fs");
const { DatabaseSync } = require("node:sqlite");
const cfg = require("./config");

fs.mkdirSync(cfg.DATA_DIR, { recursive: true });
const db = new DatabaseSync(cfg.DB_FILE);

db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  email         TEXT NOT NULL UNIQUE,
  pass_hash     TEXT NOT NULL,
  salt          TEXT NOT NULL,
  name          TEXT NOT NULL,
  headline      TEXT NOT NULL DEFAULT '',
  role          TEXT NOT NULL DEFAULT '',
  bio           TEXT NOT NULL DEFAULT '',
  gender        TEXT NOT NULL DEFAULT '',
  skills        TEXT NOT NULL DEFAULT '[]',
  interests     TEXT NOT NULL DEFAULT '[]',
  looking_for   TEXT NOT NULL DEFAULT '[]',
  offering      TEXT NOT NULL DEFAULT '[]',
  links         TEXT NOT NULL DEFAULT '{}',
  verified      INTEGER NOT NULL DEFAULT 0,
  verified_org  TEXT NOT NULL DEFAULT '',
  verify_email  TEXT,
  verify_code   TEXT,
  women_only    INTEGER NOT NULL DEFAULT 0,
  invisible     INTEGER NOT NULL DEFAULT 0,
  discover_scope TEXT NOT NULL DEFAULT 'everyone',
  sos_contact   TEXT NOT NULL DEFAULT '',
  travel_on     INTEGER NOT NULL DEFAULT 0,
  travel_until  INTEGER,
  hidden        INTEGER NOT NULL DEFAULT 0,
  is_demo       INTEGER NOT NULL DEFAULT 0,
  demo_owner    INTEGER,
  embedding     TEXT,
  created_at    INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token      TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);

-- Only the snapped grid cell is stored, never raw GPS coordinates.
CREATE TABLE IF NOT EXISTS locations (
  user_id    INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  cell_lat   REAL NOT NULL,
  cell_lng   REAL NOT NULL,
  speed      REAL NOT NULL DEFAULT 0,
  heading    REAL,
  mode       TEXT NOT NULL,
  radius     INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_loc_cell ON locations(cell_lat, cell_lng);

CREATE TABLE IF NOT EXISTS requests (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  from_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  to_id        INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  note         TEXT NOT NULL DEFAULT '',
  status       TEXT NOT NULL DEFAULT 'pending',  -- pending | accepted | declined | withdrawn | expired
  declined     INTEGER NOT NULL DEFAULT 0,
  created_at   INTEGER NOT NULL,
  responded_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_req_pair ON requests(from_id, to_id);

CREATE TABLE IF NOT EXISTS connections (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  a_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  b_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  UNIQUE(a_id, b_id)
);

CREATE TABLE IF NOT EXISTS messages (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  connection_id INTEGER NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
  sender_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body          TEXT NOT NULL,
  flagged       INTEGER NOT NULL DEFAULT 0,
  created_at    INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS blocks (
  blocker_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (blocker_id, blocked_id)
);

CREATE TABLE IF NOT EXISTS reports (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  reporter_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reported_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason      TEXT NOT NULL,
  details     TEXT NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS posts (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title      TEXT NOT NULL,
  body       TEXT NOT NULL DEFAULT '',
  tags       TEXT NOT NULL DEFAULT '[]',
  cell_lat   REAL NOT NULL,
  cell_lng   REAL NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sos_events (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  contact    TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
`);

module.exports = db;
