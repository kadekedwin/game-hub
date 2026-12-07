// Genres: a list the admin manages (add, rename, delete); each game picks its
// genres from it. Renaming or deleting one updates every game that uses it.
const now = () => new Date().toISOString();
const same = (a, b) => a.toLowerCase() === b.toLowerCase();

export function cleanGenre(v) {
  const s = String(v ?? '').trim().replace(/\s+/g, ' ');
  return [...s].length >= 2 && [...s].length <= 24 && /^[\p{L}\p{N}][\p{L}\p{N} &'+.-]*$/u.test(s) ? s : null;
}

// every genre, with how many games use it
export async function listGenres(env) {
  const [{ results: names }, { results: games }] = await env.DB.batch([
    env.DB.prepare('SELECT name FROM genres ORDER BY name COLLATE NOCASE'),
    env.DB.prepare("SELECT json_extract(data, '$.genres') AS genres FROM games"),
  ]);
  const used = games.flatMap(g => { try { return JSON.parse(g.genres) || []; } catch { return []; } });
  return names.map(({ name }) => ({ name, games: used.filter(x => same(x, name)).length }));
}

// keep only genres that exist, written the way the list writes them
export async function knownGenres(env, list) {
  const { results } = await env.DB.prepare('SELECT name FROM genres').all();
  const out = [];
  for (const x of list || []) { const k = results.find(r => same(r.name, x)); if (k && !out.includes(k.name)) out.push(k.name); }
  return out;
}

export async function addGenre(env, name) {
  await env.DB.prepare('INSERT INTO genres (name, created_at) VALUES (?, ?)').bind(name, now()).run();
}

// rename (to) or remove (to = null) a genre in every game, then in the list
export async function changeGenre(env, from, to) {
  const { results } = await env.DB.prepare('SELECT slug, data FROM games').all();
  const stmts = [];
  for (const g of results) {
    const d = JSON.parse(g.data);
    if (!(d.genres || []).some(x => same(x, from))) continue;
    d.genres = [...new Set(d.genres.flatMap(x => (same(x, from) ? (to ? [to] : []) : [x])))];
    stmts.push(env.DB.prepare('UPDATE games SET data = ?, updated_at = ? WHERE slug = ?').bind(JSON.stringify(d), now(), g.slug));
  }
  stmts.push(to ? env.DB.prepare('UPDATE genres SET name = ? WHERE name = ?').bind(to, from) : env.DB.prepare('DELETE FROM genres WHERE name = ?').bind(from));
  await env.DB.batch(stmts);
  return stmts.length - 1;
}
