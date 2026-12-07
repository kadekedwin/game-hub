// Reading and writing games and site settings in D1.
import { byOrder, SITE_DEFAULT, DEFAULT } from '../src/shared.mjs';

export async function loadSite(env) {
  const row = await env.DB.prepare('SELECT data FROM site WHERE id = 1').first();
  return { ...SITE_DEFAULT, ...(row ? JSON.parse(row.data) : {}) };
}
export async function saveSite(env, s) {
  await env.DB.prepare('INSERT INTO site (id, data) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data').bind(JSON.stringify(s)).run();
}

export function decorate(row) {
  const g = { ...DEFAULT(), ...JSON.parse(row.data), slug: row.slug };
  g.build = row.build ?? null;
  g.hasBuild = g.build !== null;
  g.builtAt = row.built_at || null;
  g.playable = !!(g.external || g.hasBuild);
  return g;
}

export async function loadGames(env) {
  const { results } = await env.DB.prepare('SELECT slug, data, build, built_at FROM games').all();
  return results.map(decorate).sort(byOrder);
}
export async function getGame(env, slug) {
  const row = await env.DB.prepare('SELECT slug, data, build, built_at FROM games WHERE slug = ?').bind(slug).first();
  return row ? decorate(row) : null;
}

// only what belongs in the stored record (not the derived fields)
export function stored(g) {
  const out = {};
  for (const k of [...Object.keys(DEFAULT()), 'mediaHash']) if (k in g) out[k] = g[k];
  return out;
}
export async function saveGame(env, g, { build = g.build ?? null, builtAt = g.builtAt ?? null } = {}) {
  await env.DB.prepare(`INSERT INTO games (slug, data, build, built_at, updated_at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(slug) DO UPDATE SET data = excluded.data, build = excluded.build, built_at = excluded.built_at, updated_at = excluded.updated_at`)
    .bind(g.slug, JSON.stringify(stored(g)), build, builtAt, new Date().toISOString()).run();
  return getGame(env, g.slug);
}
// only one game is featured at a time
export async function onlyFeatured(env, slug) {
  await env.DB.prepare(`UPDATE games SET data = json_set(data, '$.featured', json('false')) WHERE slug != ? AND json_extract(data, '$.featured') = 1`).bind(slug).run();
}

export async function listBuilds(env, slug) {
  const { results } = await env.DB.prepare('SELECT n, created_at, files, bytes, engine, note, state FROM builds WHERE slug = ? ORDER BY n DESC').bind(slug).all();
  return results;
}

// delete every R2 object under a prefix
export async function deletePrefix(env, prefix) {
  let cursor;
  do {
    const page = await env.FILES.list({ prefix, cursor, limit: 1000 });
    if (page.objects.length) await env.FILES.delete(page.objects.map(o => o.key));
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
}
