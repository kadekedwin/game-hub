-- Game progress is kept on the server for everyone, guests included.
-- A guest is a player row without a Google account (google_sub = 'guest:<id>');
-- signing in with Google turns it into an account (or merges it into one).
ALTER TABLE players ADD COLUMN guest INTEGER NOT NULL DEFAULT 0;
-- when this browser first played: the starting point for the save rules
ALTER TABLE players ADD COLUMN first_seen TEXT;
CREATE INDEX IF NOT EXISTS players_guest ON players (guest, last_login);

-- saves a game's rules refused (counted per day, game and reason, for the dashboard)
CREATE TABLE IF NOT EXISTS save_refusals (
  day    TEXT NOT NULL,
  slug   TEXT NOT NULL,
  reason TEXT NOT NULL,
  n      INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, slug, reason)
);
