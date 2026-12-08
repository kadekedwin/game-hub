-- Usernames: every account has a unique handle (@soggy_waffle_4821), picked at
-- random when the account is made. The player can change it: the first time
-- whenever they like, then once every 7 days (worker/usernames.mjs).
-- Accounts made before this get theirs the first time they're needed.
ALTER TABLE players ADD COLUMN username TEXT;              -- lowercase; NULL for guests
ALTER TABLE players ADD COLUMN username_changed_at TEXT;   -- the player's last change (NULL: never changed)
CREATE UNIQUE INDEX IF NOT EXISTS players_username ON players (username);
