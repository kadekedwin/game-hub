// npm run dev — the site plus the admin, on this computer only.
//   http://localhost:5180/        the site, rendered live from games/
//   http://localhost:5180/admin/  add / edit / disable / delete games
// The admin never ends up in the published site (npm run build leaves it out),
// and it asks for a password (set on first visit, stored hashed in .local/).
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as C from '../src/catalog.mjs';
import { homePage, allPage, listPage, gamePage, playPage, notFoundPage } from '../src/render.mjs';
import { safeJoin, sendFile, sendHTML, redirect } from '../src/files.mjs';
import * as Auth from '../src/auth.mjs';

const PORT = +process.env.PORT || 5180;
const ASSETS = path.join(C.ROOT, 'public', '_hub');
const ADMIN = path.join(C.ROOT, 'src', 'admin');
const MAX_UPLOAD = 300 * 1024 * 1024;

const json = (res, data, status = 200) => { res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(data)); };
const fail = (res, e, status = 400) => json(res, { error: e.message || String(e) }, status);

function body(req, limit = MAX_UPLOAD) {
  return new Promise((resolve, reject) => {
    const chunks = []; let n = 0;
    req.on('data', c => { n += c.length; if (n > limit) { reject(new Error('Upload is too big.')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
const jsonBody = async req => { try { return JSON.parse((await body(req, 1e6)).toString() || '{}'); } catch { throw new Error('Bad request.'); } };

// ---------- admin API ----------
// Only accepted from this computer's own pages: the custom header makes a
// browser on any other website ask first (CORS preflight), which we never allow.
function allowed(req) {
  const hostOk = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(req.headers.host || '');
  return hostOk && req.headers['x-hub-admin'] === '1';
}

async function api(req, res, parts) {
  if (!allowed(req)) return fail(res, new Error('Forbidden'), 403);

  // ---------- login ----------
  if (parts[1] === 'auth') {
    const m = req.method, what = parts[2];
    if (m === 'GET' && !what) return json(res, { setup: !Auth.hasPassword(), loggedIn: Auth.loggedIn(req), minLength: Auth.MIN_LENGTH });
    if (m === 'POST' && what === 'setup') {
      // only while no password exists yet (or when changing it while logged in)
      if (Auth.hasPassword() && !Auth.loggedIn(req)) return fail(res, new Error('A password is already set. Log in first.'), 403);
      Auth.setPassword((await jsonBody(req)).password);
      Auth.startSession(res);
      return json(res, { ok: true });
    }
    if (m === 'POST' && what === 'login') {
      if (!Auth.hasPassword()) return fail(res, new Error('Set a password first.'), 400);
      if (!Auth.checkPassword((await jsonBody(req)).password)) {
        await new Promise(r => setTimeout(r, 400)); // slow down guessing
        return fail(res, new Error('Wrong password.'), 401);
      }
      Auth.startSession(res);
      return json(res, { ok: true });
    }
    if (m === 'POST' && what === 'logout') { Auth.endSession(req, res); return json(res, { ok: true }); }
    return fail(res, new Error('Not found'), 404);
  }
  // everything else needs a login
  if (!Auth.loggedIn(req)) return fail(res, new Error('Please log in.'), 401);
  const [, , slug, sub, name] = parts; // /api/games/:slug/:sub/:name
  const m = req.method;
  const game = () => { if (!C.exists(slug)) throw Object.assign(new Error('No such game.'), { status: 404 }); return slug; };
  const withSource = g => ({ ...g, source: C.readSources()[g.slug] || null });

  if (parts[1] === 'site') {
    if (m === 'GET') return json(res, C.readSite());
    if (m === 'PUT') return json(res, C.writeSite(await jsonBody(req)));
  }
  if (parts[1] !== 'games') return fail(res, new Error('Not found'), 404);

  if (!slug) {
    if (m === 'GET') return json(res, C.loadGames().map(withSource));
    if (m === 'POST') return json(res, withSource(C.createGame(await jsonBody(req))), 201);
  }
  game();
  if (!sub) {
    if (m === 'GET') return json(res, withSource(C.readGame(slug)));
    if (m === 'PUT') return json(res, withSource(C.updateGame(slug, await jsonBody(req))));
    if (m === 'DELETE') { C.deleteGame(slug); return json(res, { ok: true }); }
  }
  if (sub === 'cover' && m === 'PUT') {
    const ext = C.imageExt(req.headers['content-type'], req.headers['x-filename']);
    if (!ext) throw new Error('Use a JPG, PNG, WebP or GIF image.');
    return json(res, withSource(C.setCover(slug, await body(req, 20e6), ext)));
  }
  if (sub === 'screenshots') {
    if (m === 'POST') {
      const ext = C.imageExt(req.headers['content-type'], req.headers['x-filename']);
      if (!ext) throw new Error('Use a JPG, PNG, WebP or GIF image.');
      return json(res, withSource(C.addScreenshot(slug, await body(req, 20e6), ext)));
    }
    if (!C.validFile(name)) throw new Error('Bad file name.');
    if (m === 'DELETE') return json(res, withSource(C.removeScreenshot(slug, name)));
    if (m === 'PATCH') return json(res, withSource(C.moveScreenshot(slug, name, (await jsonBody(req)).dir)));
  }
  if (sub === 'build') {
    if (m === 'PUT') { // a .zip of the game's build
      fs.mkdirSync(C.LOCAL_DIR, { recursive: true });
      const tmp = path.join(C.LOCAL_DIR, `upload-${Date.now()}.zip`);
      fs.writeFileSync(tmp, await body(req));
      try { return json(res, withSource(await C.installZip(slug, tmp))); } finally { fs.rmSync(tmp, { force: true }); }
    }
    if (m === 'DELETE') return json(res, withSource(C.removeBuild(slug)));
  }
  if (sub === 'source') {
    if (m === 'PUT') { C.setSource(slug, await jsonBody(req)); return json(res, withSource(C.readGame(slug))); }
    if (m === 'POST') { const r = await C.buildFromSource(slug); return json(res, { ...withSource(r.game), log: r.log }); }
  }
  return fail(res, new Error('Not found'), 404);
}

// ---------- pages ----------
const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  const p = u.pathname;
  const parts = p.split('/').filter(Boolean);
  try {
    if (parts[0] === 'api') return await api(req, res, parts);
    if (p === '/admin') return redirect(res, '/admin/');
    if (parts[0] === 'admin') {
      if (!/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(req.headers.host || '')) return sendHTML(res, 'Admin is only available on this computer.', 403);
      return sendFile(res, safeJoin(ADMIN, p.slice(7) || 'index.html')) || sendHTML(res, 'Not found', 404);
    }
    if (parts[0] === '_hub') return sendFile(res, safeJoin(ASSETS, p.slice(6))) || sendHTML(res, 'Not found', 404);

    const site = C.readSite();
    if (p === '/') return sendHTML(res, homePage(site, C.loadGames()));
    if (['all', 'favourites', 'recent'].includes(parts[0]) && parts.length === 1) {
      if (!p.endsWith('/')) return redirect(res, p + '/' + u.search);
      return sendHTML(res, parts[0] === 'all' ? allPage(site, C.loadGames()) : listPage(site, C.loadGames(), parts[0]));
    }
    const slug = parts[1];
    if (['game', 'play', 'games', 'media'].includes(parts[0]) && !C.exists(slug)) return sendHTML(res, notFoundPage(site, C.loadGames()), 404);
    if (parts[0] === 'game' || parts[0] === 'play') {
      if (!p.endsWith('/')) return redirect(res, p + '/');
      // the dev server shows every game (drafts and hidden ones too) so you can preview them
      const g = C.readGame(slug);
      return sendHTML(res, parts[0] === 'game' ? gamePage(site, C.loadGames(), g) : playPage(site, g));
    }
    if (parts[0] === 'games') {
      if (parts.length === 2 && !p.endsWith('/')) return redirect(res, p + '/');
      return sendFile(res, safeJoin(C.buildDir(slug), parts.slice(2).join('/'))) || sendHTML(res, notFoundPage(site, C.loadGames()), 404);
    }
    if (parts[0] === 'media') return sendFile(res, safeJoin(C.mediaDir(slug), parts.slice(2).join('/'))) || sendHTML(res, 'Not found', 404);
    sendHTML(res, notFoundPage(site, C.loadGames()), 404);
  } catch (e) {
    if (parts[0] !== 'api') console.error(e);
    fail(res, e, e.status || (parts[0] === 'api' ? 400 : 500));
  }
});

const HOST = process.env.HOST || '127.0.0.1';
server.listen(PORT, HOST, () => {
  console.log(`\n  Site   http://localhost:${PORT}/\n  Admin  http://localhost:${PORT}/admin/\n`);
  if (HOST !== '127.0.0.1') {
    const ips = Object.values(os.networkInterfaces()).flat().filter(i => i && i.family === 'IPv4' && !i.internal).map(i => i.address);
    for (const ip of ips) console.log(`  Network http://${ip}:${PORT}/  (the admin stays local-only)`);
  }
});
