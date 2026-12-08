// The admin API (/api/…). Everything except the login needs a logged-in admin.
// Same shape as the old local admin's API, plus versioned builds:
//   a game's files go up as build N (one file per request, so big games work
//   on Workers' small per-request limits), then build N is published,
//   and any older build can be published again (rollback).
import { resetUsername } from './usernames.mjs';
import * as Auth from './auth.mjs';
import { playerReport, saveRulesStatus } from './players.mjs';
import { listGenres, knownGenres, addGenre, changeGenre, cleanGenre } from './genres.mjs';
import { loadSite, loadGames, getGame, saveGame, onlyFeatured, listBuilds, deletePrefix } from './data.mjs';
import { FIELDS, DEFAULT, validSlug, validFile, SITE_DEFAULT } from '../src/shared.mjs';

const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers } });
const err = (message, status = 400) => json({ error: message }, status);
class Fail extends Error { constructor(m, status = 400) { super(m); this.status = status; } }
const body = async req => { try { return await req.json(); } catch { throw new Fail('Bad request.'); } };

const IMAGE_EXT = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif' };
const MAX_IMAGE = 15 * 1024 * 1024;
const MAX_FILE = 95 * 1024 * 1024; // Workers take at most 100 MB per request
const now = () => new Date().toISOString();

// a path inside a build: no climbing out, no hidden tricks
const validPath = p => typeof p === 'string' && p.length > 0 && p.length <= 400 && !p.startsWith('/') && !p.split('/').some(s => s === '' || s === '.' || s === '..') && !/[\\\0]/.test(p);

// requests must come from the admin page itself: the custom header can't be
// sent by a form or link on another site, and other origins are refused
function sameOrigin(req) {
  const origin = req.headers.get('origin');
  return req.headers.get('x-hub-admin') === '1' && (!origin || origin === new URL(req.url).origin);
}

export async function handleApi(req, env, parts) {
  try {
    if (!sameOrigin(req)) return err('Forbidden', 403);
    const m = req.method;

    // ---------- login ----------
    if (parts[1] === 'auth') {
      const what = parts[2];
      if (m === 'GET' && !what) return json({ setup: !(await Auth.hasPassword(env)), loggedIn: await Auth.loggedIn(req, env), minLength: Auth.MIN_LENGTH });
      if (m === 'POST' && what === 'setup') {
        if (await Auth.hasPassword(env) && !(await Auth.loggedIn(req, env))) return err('A password is already set. Log in first.', 403);
        await Auth.setPassword(env, (await body(req)).password);
        return json({ ok: true }, 200, { 'set-cookie': await Auth.sessionCookie(env) });
      }
      if (m === 'POST' && what === 'login') {
        if (!(await Auth.hasPassword(env))) return err('Set a password first.');
        if (!(await Auth.checkPassword(env, (await body(req)).password))) return err('Wrong password.', 401);
        return json({ ok: true }, 200, { 'set-cookie': await Auth.sessionCookie(env) });
      }
      if (m === 'POST' && what === 'logout') return json({ ok: true }, 200, { 'set-cookie': Auth.clearCookie() });
      return err('Not found', 404);
    }
    if (!(await Auth.loggedIn(req, env))) return err('Please log in.', 401);

    // the site's name etc. (fixed in site.json; read-only here)
    if (parts[1] === 'site' && m === 'GET') return json(await loadSite());
    // ---------- dashboard ----------
    if (parts[1] === 'stats' && m === 'GET') return json(await stats(env, Math.min(365, Math.max(7, +new URL(req.url).searchParams.get('days') || 30))));
    if (parts[1] === 'players' && parts[2] && m === 'GET') {
      const r = await playerReport(env, parts[2]);
      return r ? json(r) : err('No such player.', 404);
    }
    // rankings moderation: hide a player (e.g. a cheater) or reset a bad name
    if (parts[1] === 'players' && parts[2] && m === 'POST') {
      const input = await body(req);
      if ('rankBanned' in input) await env.DB.prepare('UPDATE players SET rank_banned = ? WHERE id = ? AND guest = 0').bind(input.rankBanned ? 1 : 0, parts[2]).run();
      if (input.resetName) await env.DB.prepare('UPDATE players SET nickname = NULL WHERE id = ? AND guest = 0').bind(parts[2]).run();
      if (input.resetUsername) await resetUsername(env, parts[2]);
      const r = await playerReport(env, parts[2]);
      return r ? json(r) : err('No such player.', 404);
    }
    if (parts[1] === 'players' && m === 'GET') {
      const { results } = await env.DB.prepare(`SELECT p.id, p.name, p.email, p.picture, p.username, p.created_at, p.last_login,
          (SELECT count(*) FROM saves s WHERE s.player_id = p.id AND s.scope != 'hub') AS games,
          (SELECT max(updated_at) FROM saves s WHERE s.player_id = p.id) AS last_sync
        FROM players p WHERE p.guest = 0 ORDER BY p.created_at DESC LIMIT 1000`).all();
      return json(results);
    }

    // ---------- genres: a list games pick from ----------
    if (parts[1] === 'genres') {
      const name = parts[2] ? decodeURIComponent(parts[2]) : null;
      const list = await listGenres(env);
      const found = name ? list.find(x => x.name.toLowerCase() === name.toLowerCase()) : null;
      if (!name && m === 'GET') return json(list);
      if (!name && m === 'POST') {
        const n = cleanGenre((await body(req)).name);
        if (!n) throw new Fail('A genre is 2 to 24 letters or numbers (spaces, & and dashes are fine).');
        if (list.some(x => x.name.toLowerCase() === n.toLowerCase())) throw new Fail(`"${n}" is already in the list.`);
        await addGenre(env, n);
        return json(await listGenres(env), 201);
      }
      if (!found) return err('No such genre.', 404);
      if (m === 'PUT') {
        const n = cleanGenre((await body(req)).name);
        if (!n) throw new Fail('A genre is 2 to 24 letters or numbers (spaces, & and dashes are fine).');
        if (list.some(x => x.name.toLowerCase() === n.toLowerCase() && x !== found)) throw new Fail(`"${n}" is already in the list.`);
        await changeGenre(env, found.name, n);
        return json(await listGenres(env));
      }
      if (m === 'DELETE') { await changeGenre(env, found.name, null); return json(await listGenres(env)); }
    }

    // the order of the games after the featured one (the admin list, dragged)
    if (parts[1] === 'order' && m === 'PUT') {
      const { slugs } = await body(req);
      if (!Array.isArray(slugs) || !slugs.every(validSlug)) throw new Fail('Bad order.');
      await env.DB.batch(slugs.map((slug, k) => env.DB.prepare("UPDATE games SET data = json_set(data, '$.order', ?), updated_at = ? WHERE slug = ?").bind(k + 1, new Date().toISOString(), slug)));
      return json(await loadGames(env));
    }

    if (parts[1] !== 'games') return err('Not found', 404);
    const [, , slug, sub, a, ...rest] = parts;

    // ---------- the list ----------
    if (!slug) {
      if (m === 'GET') return json(await loadGames(env));
      if (m === 'POST') {
        const input = await body(req);
        const s = String(input.slug || '');
        if (!validSlug(s)) throw new Fail('Pick a web address with letters, numbers and dashes (e.g. my-game).');
        if (await getGame(env, s)) throw new Fail(`A game with the address "${s}" already exists.`);
        const g = { ...DEFAULT(), slug: s };
        for (const [k, fix] of Object.entries(FIELDS)) if (k in input) g[k] = fix(input[k]);
        g.genres = await knownGenres(env, g.genres);
        if (!g.title) throw new Fail('The title is required.');
        // a new game joins the end of the order
        const last = await env.DB.prepare("SELECT max(json_extract(data, '$.order')) AS n FROM games").first();
        g.order = (last?.n || 0) + 1;
        const out = await saveGame(env, g, { build: null, builtAt: null });
        if (g.featured) await onlyFeatured(env, s);
        return json(out, 201);
      }
    }

    const g = validSlug(slug) ? await getGame(env, slug) : null;
    if (!g) return err('No such game.', 404);

    // ---------- one game ----------
    if (!sub) {
      if (m === 'GET') return json(g);
      if (m === 'PUT') {
        const input = await body(req);
        for (const [k, fix] of Object.entries(FIELDS)) if (k in input) g[k] = fix(input[k]);
        g.genres = await knownGenres(env, g.genres);
        if (!g.title) throw new Fail('The title is required.');
        const out = await saveGame(env, g);
        if (g.featured) await onlyFeatured(env, slug);
        return json(out);
      }
      if (m === 'DELETE') {
        // the game leaves the site; its builds and images stay in storage
        await env.DB.prepare('DELETE FROM games WHERE slug = ?').bind(slug).run();
        return json({ ok: true });
      }
    }

    // ---------- images ----------
    const image = async () => {
      const type = (req.headers.get('content-type') || '').split(';')[0];
      if (!IMAGE_EXT[type]) throw new Fail('Use a JPG, PNG, WebP or GIF image.');
      const buf = await req.arrayBuffer();
      if (buf.byteLength > MAX_IMAGE) throw new Fail('That image is too big (15 MB at most).');
      return { buf, ext: IMAGE_EXT[type] };
    };
    if (sub === 'cover' && m === 'PUT') {
      const { buf, ext } = await image();
      const name = 'cover' + ext;
      await env.FILES.put(`media/${slug}/${name}`, buf);
      if (g.cover && g.cover !== name) await env.FILES.delete(`media/${slug}/${g.cover}`);
      g.cover = name; g.version++;
      return json(await saveGame(env, g));
    }
    if (sub === 'screenshots') {
      if (m === 'POST') {
        const { buf, ext } = await image();
        const used = new Set(g.screenshots.map(s => +(/^shot-(\d+)\./.exec(s)?.[1] || 0)));
        let k = 1; while (used.has(k)) k++;
        const name = `shot-${k}${ext}`;
        await env.FILES.put(`media/${slug}/${name}`, buf);
        g.screenshots.push(name); g.version++;
        return json(await saveGame(env, g));
      }
      const name = a;
      if (!validFile(name) || !g.screenshots.includes(name)) throw new Fail('No such screenshot.', 404);
      if (m === 'DELETE') {
        await env.FILES.delete(`media/${slug}/${name}`);
        g.screenshots = g.screenshots.filter(s => s !== name); g.version++;
        return json(await saveGame(env, g));
      }
      if (m === 'PATCH') {
        const dir = Math.sign((await body(req)).dir || 0), i = g.screenshots.indexOf(name), j = i + dir;
        if (j >= 0 && j < g.screenshots.length) [g.screenshots[i], g.screenshots[j]] = [g.screenshots[j], g.screenshots[i]];
        return json(await saveGame(env, g));
      }
    }

    // ---------- builds ----------
    // stop serving game files (the game shows "Coming soon"); the builds stay
    if (sub === 'build' && m === 'DELETE') return json(await saveGame(env, g, { build: null, builtAt: null }));

    if (sub === 'builds') {
      if (!a) {
        if (m === 'GET') {
          // each build says whether it carries save rules (hub-save.json)
          const list = await listBuilds(env, slug);
          for (const b of list) if (b.state === 'ready') b.rules = await saveRulesStatus(env, { slug, build: b.n, hasBuild: true });
          return json(list);
        }
        if (m === 'POST') {
          // start a new build: the files follow one by one
          const input = await body(req);
          const last = await env.DB.prepare('SELECT max(n) AS n FROM builds WHERE slug = ?').bind(slug).first();
          const n = (last?.n || 0) + 1;
          await env.DB.prepare(`INSERT INTO builds (slug, n, created_at, files, bytes, engine, note, state) VALUES (?, ?, ?, ?, ?, ?, ?, 'uploading')`)
            .bind(slug, n, now(), +input.files || 0, +input.bytes || 0, String(input.engine || 'html5').slice(0, 20), String(input.note || 'uploaded in the admin').slice(0, 200)).run();
          return json({ n }, 201);
        }
      }
      const n = Number(a);
      const b = Number.isInteger(n) ? await env.DB.prepare('SELECT * FROM builds WHERE slug = ? AND n = ?').bind(slug, n).first() : null;
      if (!b) return err('No such build.', 404);

      if (rest[0] === 'files' && m === 'PUT') {
        if (b.state !== 'uploading') throw new Fail('This build is finished; upload a new build instead.');
        const path = decodeURIComponent(rest.slice(1).join('/'));
        if (!validPath(path)) throw new Fail(`Bad file path: ${path}`);
        const size = +(req.headers.get('content-length') || 0);
        if (size > MAX_FILE) throw new Fail(`${path} is too big (95 MB per file at most).`);
        await env.FILES.put(`builds/${slug}/${n}/${path}`, await req.arrayBuffer());
        return json({ ok: true });
      }
      if (rest[0] === 'finish' && m === 'POST') {
        if (b.state !== 'uploading') throw new Fail('This build is already finished.');
        if (!(await env.FILES.head(`builds/${slug}/${n}/index.html`))) throw new Fail('No index.html at the top of the build, so it would never start.');
        // count what actually arrived
        let files = 0, bytes = 0, cursor;
        do {
          const page = await env.FILES.list({ prefix: `builds/${slug}/${n}/`, cursor, limit: 1000 });
          for (const o of page.objects) { files++; bytes += o.size; }
          cursor = page.truncated ? page.cursor : undefined;
        } while (cursor);
        await env.DB.prepare(`UPDATE builds SET state = 'ready', files = ?, bytes = ? WHERE slug = ? AND n = ?`).bind(files, bytes, slug, n).run();
        if ((await body(req)).publish) {
          if (g.external) g.external = '';
          return json(await saveGame(env, g, { build: n, builtAt: now() }));
        }
        return json(g);
      }
      if (rest[0] === 'publish' && m === 'POST') {
        if (b.state !== 'ready') throw new Fail('This build is still uploading.');
        if (g.external) g.external = '';
        return json(await saveGame(env, g, { build: n, builtAt: b.created_at }));
      }
      if (!rest.length && m === 'DELETE') {
        if (g.build === n) throw new Fail("That's the build players get right now. Publish another one (or remove the game files) first.");
        await deletePrefix(env, `builds/${slug}/${n}/`);
        await env.DB.prepare('DELETE FROM builds WHERE slug = ? AND n = ?').bind(slug, n).run();
        return json({ ok: true });
      }
    }
    return err('Not found', 404);
  } catch (e) {
    if (!(e instanceof Fail) && !e.status) console.error(e);
    return err(e.message || 'Something went wrong.', e.status || 500);
  }
}

// Everything the dashboard shows, for the last `days` days (UTC dates).
async function stats(env, days) {
  const day = n => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
  const from = day(days - 1), today = day(0), yesterday = day(1), weekAgo = day(6);
  const q = (sql, ...b) => env.DB.prepare(sql).bind(...b);
  const [visitors, views, top, signups, accounts, games, builds, saves, recentPlayers, recentBuilds, refusals] = (await env.DB.batch([
    q('SELECT day, count(*) AS n, sum(signed_in) AS signed FROM daily_visitors WHERE day >= ? GROUP BY day', from),
    q(`SELECT day, sum(views) AS views, sum(CASE WHEN kind = 'play' THEN views ELSE 0 END) AS plays FROM page_views WHERE day >= ? GROUP BY day`, from),
    q(`SELECT slug, sum(CASE WHEN kind = 'play' THEN views ELSE 0 END) AS plays, sum(CASE WHEN kind = 'game' THEN views ELSE 0 END) AS pages
       FROM page_views WHERE day >= ? AND slug != '' GROUP BY slug ORDER BY plays DESC, pages DESC LIMIT 8`, from),
    q('SELECT substr(created_at, 1, 10) AS day, count(*) AS n FROM players WHERE guest = 0 AND created_at >= ? GROUP BY day', from),
    q(`SELECT count(*) AS total, sum(created_at >= ?) AS week, sum(created_at >= ?) AS today, sum(last_login >= ?) AS active FROM players WHERE guest = 0`, weekAgo, today, weekAgo),
    q(`SELECT slug, json_extract(data, '$.title') AS title, json_extract(data, '$.status') AS status FROM games`),
    q(`SELECT count(*) AS n, coalesce(sum(bytes), 0) AS bytes FROM builds WHERE state = 'ready'`),
    q(`SELECT (SELECT count(*) FROM saves WHERE scope != 'hub') AS saves,
         (SELECT count(DISTINCT s.player_id) FROM saves s JOIN players p ON p.id = s.player_id WHERE s.scope != 'hub' AND p.guest = 0) AS players,
         (SELECT count(DISTINCT s.player_id) FROM saves s JOIN players p ON p.id = s.player_id WHERE s.scope != 'hub' AND p.guest = 1) AS guests`),
    q('SELECT name, email, created_at AS at FROM players WHERE guest = 0 ORDER BY created_at DESC LIMIT 8'),
    q('SELECT slug, n, created_at AS at, files, bytes FROM builds WHERE state = ? ORDER BY created_at DESC LIMIT 8', 'ready'),
    q('SELECT slug, reason, sum(n) AS n FROM save_refusals WHERE day >= ? GROUP BY slug, reason ORDER BY n DESC LIMIT 20', from),
  ])).map(r => r.results);

  const byDay = (rows, f) => Object.fromEntries(rows.map(r => [r.day, f(r)]));
  const vis = byDay(visitors, r => r), pv = byDay(views, r => r), su = byDay(signups, r => r.n);
  const series = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = day(i);
    series.push({ day: d, visitors: vis[d]?.n || 0, signedIn: vis[d]?.signed || 0, views: pv[d]?.views || 0, plays: pv[d]?.plays || 0, signups: su[d] || 0 });
  }
  const titles = Object.fromEntries(games.map(g => [g.slug, g.title]));
  const count = st => games.filter(g => g.status === st).length;
  const sum = k => series.reduce((n, x) => n + x[k], 0);
  const recent = [
    ...recentPlayers.map(r => ({ type: 'player', at: r.at, text: `${r.name || r.email || 'Someone'} created an account` })),
    ...recentBuilds.map(r => ({ type: 'build', at: r.at, text: `${titles[r.slug] || r.slug}: build ${r.n} uploaded`, slug: r.slug })),
  ].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 10);
  return {
    days, today, series,
    totals: {
      visitorsToday: vis[today]?.n || 0, visitorsYesterday: vis[yesterday]?.n || 0,
      playsToday: pv[today]?.plays || 0, playsYesterday: pv[yesterday]?.plays || 0,
      viewsToday: pv[today]?.views || 0,
      visitors: sum('visitors'), plays: sum('plays'), views: sum('views'), signups: sum('signups'),
    },
    topGames: top.map(t => ({ ...t, title: titles[t.slug] || t.slug })),
    accounts: accounts[0],
    games: { total: games.length, published: count('published'), maintenance: count('maintenance'), hidden: count('hidden'), draft: count('draft'), builds: builds[0].n, bytes: builds[0].bytes },
    saves: { ...saves[0], refused: refusals.reduce((n, r) => n + r.n, 0) },
    refusals: refusals.map(r => ({ ...r, title: titles[r.slug] || r.slug })),
    recent,
  };
}
