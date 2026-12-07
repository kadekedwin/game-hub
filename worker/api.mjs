// The admin API (/api/…). Everything except the login needs a logged-in admin.
// Same shape as the old local admin's API, plus versioned builds:
//   a game's files go up as build N (one file per request, so big games work
//   on Workers' small per-request limits), then build N is published,
//   and any older build can be published again (rollback).
import * as Auth from './auth.mjs';
import { loadSite, saveSite, loadGames, getGame, saveGame, onlyFeatured, listBuilds, deletePrefix } from './data.mjs';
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

    // ---------- site settings ----------
    if (parts[1] === 'site') {
      if (m === 'GET') return json(await loadSite(env));
      if (m === 'PUT') {
        const input = await body(req), s = await loadSite(env);
        for (const k of Object.keys(SITE_DEFAULT)) if (typeof input[k] === 'string') s[k] = input[k].trim().slice(0, 120);
        await saveSite(env, s);
        return json(s);
      }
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
        if (!g.title) throw new Fail('The title is required.');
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
        if (m === 'GET') return json(await listBuilds(env, slug));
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
