-- Rankings: each player's best score per game ranking ("board"), kept from
-- the saves the server accepted (worker/rankings.mjs).
ALTER TABLE players ADD COLUMN nickname TEXT;                          -- the name on rankings (empty: first name + initial)
ALTER TABLE players ADD COLUMN ranked INTEGER NOT NULL DEFAULT 1;      -- the player's choice: show me on rankings
ALTER TABLE players ADD COLUMN rank_banned INTEGER NOT NULL DEFAULT 0; -- hidden from rankings by the admin

CREATE TABLE IF NOT EXISTS scores (
  slug      TEXT NOT NULL,
  board     TEXT NOT NULL,
  player_id TEXT NOT NULL,
  value     REAL NOT NULL,
  value2    REAL NOT NULL DEFAULT 0,   -- breaks ties (e.g. fish after wave)
  at        TEXT NOT NULL,             -- when this best was reached (earlier wins a full tie)
  PRIMARY KEY (slug, board, player_id)
);
CREATE INDEX IF NOT EXISTS scores_rank ON scores (slug, board, value DESC, value2 DESC, at);
CREATE INDEX IF NOT EXISTS scores_player ON scores (player_id);

-- which build's rankings the scores were last filled in for
CREATE TABLE IF NOT EXISTS score_boards (
  slug   TEXT PRIMARY KEY,
  build  INTEGER,
  boards TEXT
);
