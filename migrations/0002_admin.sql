-- The admin login (one admin). The password is stored only as a salted
-- PBKDF2 hash; `secret` signs the login cookie (changing the password makes a
-- new secret, which logs every other session out).
CREATE TABLE IF NOT EXISTS admin (
  id           INTEGER PRIMARY KEY CHECK (id = 1),
  salt         TEXT NOT NULL,
  hash         TEXT NOT NULL,
  iterations   INTEGER NOT NULL,
  secret       TEXT NOT NULL,
  failures     INTEGER NOT NULL DEFAULT 0,
  locked_until INTEGER NOT NULL DEFAULT 0,
  updated_at   TEXT NOT NULL
);

-- a build is "uploading" until all its files are in, then "ready"
ALTER TABLE builds ADD COLUMN state TEXT NOT NULL DEFAULT 'ready';
