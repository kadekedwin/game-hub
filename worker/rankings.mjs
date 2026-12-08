// Rankings. A game's rankings ("boards") are listed in its hub-save.json; the
// scores come only from saves the server accepted (checked against the same
// file), and each player's BEST counts, so spending or starting over never
// drops anyone. Shown: signed-in players who didn't opt out and weren't hidden
// by the admin. Guests' scores are kept too, so they show up once they sign in.
//
// The hub ranking: a top-100 place in a game's main (first) ranking gives
// points, #1 = 100 … #100 = 1, added up over all games.
import { loadRules } from './rules.mjs';
import { loadGames } from './data.mjs';
import { isListed } from '../src/shared.mjs';
import { assignUsername } from './usernames.mjs';

const VISIBLE = 'p.guest = 0 AND p.ranked = 1 AND p.rank_banned = 0';
const TOP = 100;
const now = () => new Date().toISOString();

// the name other players see: the nickname the player picked, else their
// @username (older accounts without one yet: first name + initial). Never
// anything that looks like an email.
export function displayName(p) {
  if (p.nickname) return p.nickname;
  if (p.username) return p.username;
  const parts = String(p.name || '').includes('@') ? [] : String(p.name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return 'Player';
  return parts[0].slice(0, 16) + (parts[1] ? ` ${[...parts[1]][0].toUpperCase()}.` : '');
}
export function cleanNickname(v) {
  const s = String(v ?? '').trim().replace(/\s+/g, ' ');
  if (!s) return '';
  if ([...s].length < 2 || [...s].length > 20 || !/^[\p{L}\p{N}][\p{L}\p{N} ._'-]*$/u.test(s)) return null;
  return s;
}

const num = v => Number(v).toLocaleString('en-US', { maximumFractionDigits: 1 });
export const shown = (b, value, value2) => String(b.format || '{value}').replace(/\{value\}/g, num(value)).replace(/\{then\}/g, num(value2));

// keep the better of the old and new score
const UPSERT = `ON CONFLICT(slug, board, player_id) DO UPDATE SET
  value  = CASE WHEN excluded.value > value OR (excluded.value = value AND excluded.value2 > value2) THEN excluded.value  ELSE value  END,
  value2 = CASE WHEN excluded.value > value OR (excluded.value = value AND excluded.value2 > value2) THEN excluded.value2 ELSE value2 END,
  at     = CASE WHEN excluded.value > value OR (excluded.value = value AND excluded.value2 > value2) THEN excluded.at     ELSE at     END`;

// the statements that record a just-accepted save's scores
export function scoreStatements(env, playerId, slug, data, rules) {
  const out = [];
  for (const b of rules?.rankings || []) {
    const v = data?.[b.field];
    if (typeof v !== 'number' || !Number.isFinite(v)) continue;
    const v2 = b.then && typeof data[b.then] === 'number' ? data[b.then] : 0;
    out.push(env.DB.prepare(`INSERT INTO scores (slug, board, player_id, value, value2, at) VALUES (?, ?, ?, ?, ?, ?) ${UPSERT}`).bind(slug, b.id, playerId, v, v2, now()));
  }
  return out;
}

// a guest signed in to an existing account: their bests count for the account
export function moveScores(env, from, to) {
  return [
    env.DB.prepare(`INSERT INTO scores (slug, board, player_id, value, value2, at) SELECT slug, board, ?, value, value2, at FROM scores WHERE player_id = ? ${UPSERT}`).bind(to, from),
    env.DB.prepare('DELETE FROM scores WHERE player_id = ?').bind(from),
  ];
}

// After a new build changes a game's rankings, fill them in from the saves
// players already have (once per build), and drop rankings that are gone.
async function ensureBoards(env, g, rules) {
  const boards = rules?.rankings || [];
  const ids = JSON.stringify(boards.map(b => [b.id, b.field, b.then || '']));
  const mark = await env.DB.prepare('SELECT build, boards FROM score_boards WHERE slug = ?').bind(g.slug).first();
  if (mark && mark.build === g.build && mark.boards === ids) return;
  const stmts = [env.DB.prepare(`DELETE FROM scores WHERE slug = ? AND board NOT IN (SELECT value FROM json_each(?))`).bind(g.slug, JSON.stringify(boards.map(b => b.id)))];
  for (const b of boards) {
    stmts.push(env.DB.prepare(`INSERT INTO scores (slug, board, player_id, value, value2, at)
      SELECT ?, ?, player_id, json_extract(data, ?), ${b.then ? 'coalesce(json_extract(data, ?), 0)' : '0'}, updated_at FROM saves
      WHERE scope = ? AND typeof(json_extract(data, ?)) IN ('integer', 'real') ${UPSERT}`)
      .bind(...[g.slug, b.id, `$.${b.field}`, ...(b.then ? [`$.${b.then}`] : []), g.slug, `$.${b.field}`]));
  }
  stmts.push(env.DB.prepare('INSERT INTO score_boards (slug, build, boards) VALUES (?, ?, ?) ON CONFLICT(slug) DO UPDATE SET build = excluded.build, boards = excluded.boards').bind(g.slug, g.build, ids));
  await env.DB.batch(stmts);
}

// a game's rankings, each with its top players
export async function gameBoards(env, g, { limit = TOP } = {}) {
  if (!g?.hasBuild || g.external) return [];
  const rules = await loadRules(env, g);
  if (!rules?.rankings?.length || rules.broken) return [];
  await ensureBoards(env, g, rules);
  const res = await env.DB.batch(rules.rankings.map(b => env.DB.prepare(`SELECT s.player_id AS pid, p.name, p.nickname, p.username, s.value, s.value2, s.at FROM scores s JOIN players p ON p.id = s.player_id
    WHERE s.slug = ? AND s.board = ? AND ${VISIBLE} ORDER BY s.value DESC, s.value2 DESC, s.at ASC LIMIT ?`).bind(g.slug, b.id, limit)));
  // accounts from before usernames get theirs now (their page is linked from here)
  for (const r of res.flatMap(x => x.results)) if (!r.username) r.username = await assignUsername(env, r.pid);
  return rules.rankings.map((b, i) => ({
    id: b.id, title: b.title, about: b.about || '',
    rows: res[i].results.map((r, k) => ({ rank: k + 1, pid: r.pid, name: displayName(r), user: r.username, shown: shown(b, r.value, r.value2), at: r.at })), // pid: server-side only
    def: b,
  }));
}

// where one player stands in each of a game's rankings (also for guests: "sign in to take #12")
export async function playerRanks(env, g, playerId) {
  const rules = await loadRules(env, g);
  if (!rules?.rankings?.length || rules.broken) return [];
  await ensureBoards(env, g, rules);
  const out = [];
  for (const b of rules.rankings) {
    const me = await env.DB.prepare('SELECT value, value2, at FROM scores WHERE slug = ? AND board = ? AND player_id = ?').bind(g.slug, b.id, playerId).first();
    if (!me) continue;
    const above = await env.DB.prepare(`SELECT count(*) AS n FROM scores s JOIN players p ON p.id = s.player_id
      WHERE s.slug = ? AND s.board = ? AND ${VISIBLE} AND s.player_id != ?
        AND (s.value > ? OR (s.value = ? AND s.value2 > ?) OR (s.value = ? AND s.value2 = ? AND s.at < ?))`)
      .bind(g.slug, b.id, playerId, me.value, me.value, me.value2, me.value, me.value2, me.at).first();
    out.push({ board: b.id, title: b.title, rank: above.n + 1, shown: shown(b, me.value, me.value2) });
  }
  return out;
}

// the hub ranking: points from every game's main ranking
export async function hubRanking(env, { games } = {}) {
  games = (games || (await loadGames(env))).filter(g => isListed(g) && g.hasBuild && !g.external);
  const per = [];
  for (const g of games) {
    const boards = await gameBoards(env, g, { limit: TOP });
    if (boards.length) per.push({ g, board: boards[0] });
  }
  // the same player across games: by id (names can repeat)
  const ids = new Map();
  for (const { g, board } of per) {
    for (const r of board.rows) {
      const e = ids.get(r.pid) || { pid: r.pid, name: r.name, user: r.user, points: 0, games: [] };
      e.points += TOP + 1 - r.rank;
      e.games.push({ slug: g.slug, title: g.title, rank: r.rank });
      ids.set(r.pid, e);
    }
  }
  const rows = [...ids.values()].sort((a, b) => b.points - a.points || b.games.length - a.games.length || a.name.localeCompare(b.name))
    .map((e, k) => ({ ...e, rank: k + 1, games: e.games.sort((a, b) => a.rank - b.rank) }));
  return { rows, games: per };
}
