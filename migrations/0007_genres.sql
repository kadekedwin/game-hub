-- Genres are a list the admin manages; games pick theirs from it.
CREATE TABLE IF NOT EXISTS genres (
  name       TEXT PRIMARY KEY COLLATE NOCASE,
  created_at TEXT NOT NULL
);
-- start with the genres games already have
INSERT OR IGNORE INTO genres (name, created_at)
  SELECT DISTINCT trim(j.value), strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
  FROM games, json_each(json_extract(games.data, '$.genres')) AS j
  WHERE trim(j.value) != '';
