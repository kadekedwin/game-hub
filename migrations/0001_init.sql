-- Game Hub database (Cloudflare D1).
-- Game files and images live in R2:
--   builds/<slug>/<n>/...   build number n of a game (never overwritten)
--   media/<slug>/<file>     cover and screenshots

-- site settings: one row
CREATE TABLE IF NOT EXISTS site (
  id   INTEGER PRIMARY KEY CHECK (id = 1),
  data TEXT NOT NULL                    -- JSON: title, tagline, author
);

CREATE TABLE IF NOT EXISTS games (
  slug       TEXT PRIMARY KEY,
  data       TEXT NOT NULL,             -- JSON: the game.json fields (title, status, cover, screenshots, version…)
  build      INTEGER,                   -- the build players get (NULL = no game files)
  built_at   TEXT,
  updated_at TEXT NOT NULL
);

-- every uploaded build of every game, so publishing and rolling back is just
-- pointing games.build at another number
CREATE TABLE IF NOT EXISTS builds (
  slug       TEXT NOT NULL,
  n          INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  files      INTEGER NOT NULL DEFAULT 0,
  bytes      INTEGER NOT NULL DEFAULT 0,
  engine     TEXT,                      -- html5, unity, godot…
  note       TEXT,
  PRIMARY KEY (slug, n)
);
