-- Privacy-friendly visit counting for the admin dashboard.
-- No cookies, no IP addresses stored: a visitor is counted once per day as a
-- hash of (a secret, the date, IP, browser). The date is part of the hash, so
-- the same person can't be followed from one day to the next.
CREATE TABLE IF NOT EXISTS page_views (
  day   TEXT NOT NULL,                 -- YYYY-MM-DD (UTC)
  kind  TEXT NOT NULL,                 -- home, all, favourites, recent, game, play, privacy, notfound
  slug  TEXT NOT NULL DEFAULT '',      -- the game, for game/play pages
  views INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, kind, slug)
);
CREATE TABLE IF NOT EXISTS daily_visitors (
  day       TEXT NOT NULL,
  hash      TEXT NOT NULL,
  signed_in INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, hash)
);
CREATE TABLE IF NOT EXISTS analytics_salt (
  id     INTEGER PRIMARY KEY CHECK (id = 1),
  secret TEXT NOT NULL
);
