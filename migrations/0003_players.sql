-- Player accounts (Google sign-in) and their synced saves.
-- Guests never appear here: their data stays in their browser.
CREATE TABLE IF NOT EXISTS players (
  id         TEXT PRIMARY KEY,          -- random id
  google_sub TEXT UNIQUE NOT NULL,      -- Google's stable account id
  email      TEXT,
  name       TEXT,
  picture    TEXT,
  created_at TEXT NOT NULL,
  last_login TEXT NOT NULL
);

-- signed-in browsers: only a SHA-256 hash of the cookie token is stored
CREATE TABLE IF NOT EXISTS player_sessions (
  token_hash TEXT PRIMARY KEY,
  player_id  TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS player_sessions_player ON player_sessions (player_id);

-- one row per player per "scope": 'hub' (favourites + playtime) or a game slug
CREATE TABLE IF NOT EXISTS saves (
  player_id  TEXT NOT NULL,
  scope      TEXT NOT NULL,
  data       TEXT NOT NULL,             -- JSON
  summary    TEXT,                      -- e.g. "Day 4 · $305" (from <prefix>summary)
  rev        INTEGER NOT NULL,          -- goes up by one on every change
  updated_at TEXT NOT NULL,
  device     TEXT,
  PRIMARY KEY (player_id, scope)
);

-- the version a player chose NOT to keep when two saves conflicted: nothing is thrown away
CREATE TABLE IF NOT EXISTS save_backups (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  player_id  TEXT NOT NULL,
  scope      TEXT NOT NULL,
  data       TEXT NOT NULL,
  summary    TEXT,
  saved_at   TEXT NOT NULL,
  reason     TEXT
);
CREATE INDEX IF NOT EXISTS save_backups_player ON save_backups (player_id, scope);
