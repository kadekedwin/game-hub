// Game Hub on Cloudflare Workers.
// Pages are rendered from D1 on every visit; game files and images are read
// from R2. Adding, changing or removing a game is a database/storage change:
// the Worker itself never needs to be redeployed for it.
//
// Addresses are exactly the same as the old static site, so players' saves,
// favourites and playtime (kept in their browser for this domain) carry over.
import { homePage, allPage, listPage, gamePage, playPage, notFoundPage } from '../src/render.mjs';
import { isListed, validSlug, MIME, extOf } from '../src/shared.mjs';
import { loadSite, loadGames } from './data.mjs';
import { handleApi } from './api.mjs';
import { loggedIn } from './auth.mjs';

const HTML = { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' };
const html = (body, status = 200) => new Response(body, { status, headers: HTML });
const redirect = to => new Response(null, { status: 307, headers: { location: to } });

// ---------- files from R2 ----------
// Compressed builds (Unity's .br / .gz files) are sent as they are, with the
// encoding header and the type of the file inside, so the browser unpacks them.
function fileHeaders(name) {
  let ext = extOf(name), encoding = null;
  if (ext === '.br' || ext === '.gz') {
    encoding = ext === '.br' ? 'br' : 'gzip';
    ext = extOf(name.slice(0, -3));
  }
  const h = new Headers({ 'content-type': MIME[ext] || 'application/octet-stream' });
  if (encoding) h.set('content-encoding', encoding);
  return h;
}

async function serveObject(env, req, key, { cache = 'public, max-age=60' } = {}) {
  const obj = await env.FILES.get(key, { onlyIf: req.headers });
  if (!obj) return null;
  const headers = fileHeaders(key);
  headers.set('etag', obj.httpEtag);
  headers.set('cache-control', cache);
  // the If-None-Match / If-Modified-Since check matched: nothing new to send
  if (!('body' in obj)) return new Response(null, { status: 304, headers });
  return new Response(req.method === 'HEAD' ? null : obj.body, { headers, encodeBody: 'manual' });
}

// ---------- routes ----------
async function route(req, env) {
  const u = new URL(req.url);
  const p = u.pathname;
  const parts = p.split('/').filter(Boolean);
  if (parts[0] === 'api') return handleApi(req, env, parts);

  const [site, games, admin] = await Promise.all([loadSite(env), loadGames(env), loggedIn(req, env)]);
  const listed = games.filter(isListed);
  const notFound = () => html(notFoundPage(site, listed), 404);

  // the admin's private preview of any build: /preview/<slug>/<n>/…
  if (parts[0] === 'preview' && admin && validSlug(parts[1]) && /^\d+$/.test(parts[2] || '')) {
    if (parts.length === 3 && !p.endsWith('/')) return redirect(p + '/');
    let rest = decodeURIComponent(p.split('/').slice(4).join('/'));
    if (rest.includes('..')) return notFound();
    if (rest === '' || rest.endsWith('/')) rest += 'index.html';
    return (await serveObject(env, req, `builds/${parts[1]}/${parts[2]}/${rest}`, { cache: 'no-store' })) || notFound();
  }

  if (p === '/') return html(homePage(site, listed));

  if (['all', 'favourites', 'recent'].includes(parts[0]) && parts.length === 1) {
    if (!p.endsWith('/')) return redirect(p + '/' + u.search);
    return html(parts[0] === 'all' ? allPage(site, listed) : listPage(site, listed, parts[0]));
  }

  const slug = parts[1];
  // logged in, you can open drafts and hidden games too (a preview of their pages)
  const g = validSlug(slug) ? (admin ? games : listed).find(x => x.slug === slug) : null;
  if (['game', 'play', 'games', 'media'].includes(parts[0]) && !g) return notFound();

  if (parts[0] === 'game' && parts.length === 2) {
    if (!p.endsWith('/')) return redirect(p + '/');
    return html(gamePage(site, listed, g));
  }
  if (parts[0] === 'play' && parts.length === 2) {
    if (g.external) return notFound();
    if (!p.endsWith('/')) return redirect(p + '/');
    return html(playPage(site, g));
  }
  if (parts[0] === 'games') {
    // only published games hand out their files ("back soon" keeps its page only)
    if ((g.status !== 'published' && !admin) || !g.hasBuild) return notFound();
    if (parts.length === 2 && !p.endsWith('/')) return redirect(p + '/');
    let rest = decodeURIComponent(p.slice(`/games/${slug}/`.length));
    if (rest.includes('..')) return notFound();
    if (rest === '' || rest.endsWith('/')) rest += 'index.html';
    return (await serveObject(env, req, `builds/${slug}/${g.build}/${rest}`)) || notFound();
  }
  if (parts[0] === 'media' && parts.length === 3) {
    const name = decodeURIComponent(parts[2]);
    if (name.includes('/') || name.includes('..')) return notFound();
    // media links carry ?v=<version>, so they can be cached for a long time
    return (await serveObject(env, req, `media/${slug}/${name}`, { cache: 'public, max-age=31536000, immutable' })) || notFound();
  }
  return notFound();
}

export default {
  async fetch(req, env) {
    const api = new URL(req.url).pathname.startsWith('/api/');
    if (!api && req.method !== 'GET' && req.method !== 'HEAD') return new Response('Method not allowed', { status: 405 });
    try {
      return await route(req, env);
    } catch (e) {
      console.error(e);
      return new Response('Something went wrong on our side. Please try again.', { status: 500, headers: { 'content-type': 'text/plain; charset=utf-8' } });
    }
  },
};
