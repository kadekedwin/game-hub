// Game Hub on Cloudflare Workers.
// Pages are rendered from D1 on every visit; game files and images are read
// from R2. Adding, changing or removing a game is a database/storage change:
// the Worker itself never needs to be redeployed for it.
//
// Addresses are exactly the same as the old static site, so favourites,
// playtime and old in-browser saves (games bring them to the server once) carry over.
import { homePage, genrePage, listPage, gamePage, playPage, notFoundPage, privacyPage, termsPage, aboutPage, profilePage, playerPage, rankingsPage, gameRankingPage } from '../src/render.mjs';
import { isListed, validSlug, slugify, MIME, extOf } from '../src/shared.mjs';
import { loadSite, loadGames } from './data.mjs';
import { handleApi } from './api.mjs';
import { loggedIn } from './auth.mjs';
import { handleAuth, handlePlayerApi, publicProfile } from './players.mjs';
import { countView } from './analytics.mjs';
import { gameBoards, hubRanking } from './rankings.mjs';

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
async function route(req, env, ctx) {
  const u = new URL(req.url);
  const p = u.pathname;
  const parts = p.split('/').filter(Boolean);
  if (parts[0] === 'api' && parts[1] === 'player') return handlePlayerApi(req, env, parts);
  if (parts[0] === 'api') return handleApi(req, env, parts);
  if (parts[0] === 'auth') return handleAuth(req, env, parts);

  const [site, games, admin] = await Promise.all([loadSite(env), loadGames(env), loggedIn(req, env)]);
  const listed = games.filter(isListed);
  // visits are counted for the dashboard (not your own, while you're logged in to the admin)
  const view = (kind, slug) => { if (!admin) countView(req, env, ctx, kind, slug); };
  const notFound = () => { if (parts[0] !== 'games' && parts[0] !== 'media') view('notfound'); return html(notFoundPage(site, listed), 404); };

  // the admin's private preview of any build: /preview/<slug>/<n>/…
  if (parts[0] === 'preview' && admin && validSlug(parts[1]) && /^\d+$/.test(parts[2] || '')) {
    if (parts.length === 3 && !p.endsWith('/')) return redirect(p + '/');
    let rest = decodeURIComponent(p.split('/').slice(4).join('/'));
    if (rest.includes('..')) return notFound();
    if (rest === '' || rest.endsWith('/')) rest += 'index.html';
    return (await serveObject(env, req, `builds/${parts[1]}/${parts[2]}/${rest}`, { cache: 'no-store' })) || notFound();
  }

  if (p === '/') {
    view('home');
    const since = new Date(Date.now() - 6 * 864e5).toISOString().slice(0, 10);
    const { results } = await env.DB.prepare("SELECT slug, sum(views) AS n FROM page_views WHERE kind = 'play' AND day >= ? AND slug != '' GROUP BY slug").bind(since).all().catch(() => ({ results: [] }));
    return html(homePage(site, listed, { popular: Object.fromEntries(results.map(r => [r.slug, r.n])) }));
  }

  if (parts[0] === 'profile' && parts.length === 1) {
    if (!p.endsWith('/')) return redirect(p + '/');
    return new Response(profilePage(site, listed), { headers: { ...HTML, 'cache-control': 'no-store' } });
  }
  if (parts[0] === 'about' && parts.length === 1) {
    view('about');
    return html(aboutPage(site, listed));
  }
  if (parts[0] === 'terms' && parts.length === 1) {
    view('terms');
    return html(termsPage(site, listed));
  }
  if (parts[0] === 'privacy' && parts.length === 1) {
    view('privacy');
    return html(privacyPage(site, listed));
  }
  // rankings: the hub's, and each game's
  // a player's public page: /@username
  if (parts.length === 1 && parts[0].startsWith('@')) {
    const name = decodeURIComponent(parts[0].slice(1));
    if (!/^[a-zA-Z][a-zA-Z0-9_.]{2,23}$/.test(name)) return notFound();
    if (name !== name.toLowerCase() || p.endsWith('/')) return redirect('/@' + name.toLowerCase());
    const pp = await publicProfile(env, name);
    if (!pp) return notFound();
    view('player');
    return html(playerPage(site, listed, pp));
  }
  if (parts[0] === 'rankings' && parts.length === 1) {
    if (!p.endsWith('/')) return redirect(p + '/');
    view('rankings');
    const { rows, games: per } = await hubRanking(env, { games });
    return html(rankingsPage(site, listed, { rows, games: per }));
  }
  if (parts[0] === 'rankings' && parts.length === 2) {
    const rg = validSlug(parts[1]) ? listed.find(x => x.slug === parts[1]) : null;
    const boards = rg ? await gameBoards(env, rg) : [];
    if (!boards.length) return notFound();
    if (!p.endsWith('/')) return redirect(p + '/' + u.search);
    view('rankings', rg.slug);
    return html(gameRankingPage(site, listed, rg, boards, u.searchParams.get('board')));
  }
  // the old "All games" page: Home lists every game now (a genre filter becomes the genre's page)
  if (parts[0] === 'all' && parts.length === 1) {
    const gq = u.searchParams.get('genre'), q = u.searchParams.get('q');
    return new Response(null, { status: 301, headers: { location: gq ? `/genre/${slugify(gq)}/` : q ? `/?q=${encodeURIComponent(q)}` : '/' } });
  }
  // one genre's games
  if (parts[0] === 'genre' && parts.length === 2) {
    const genre = [...new Set(listed.flatMap(g => g.genres))].find(x => slugify(x) === parts[1]);
    if (!genre) return notFound();
    if (!p.endsWith('/')) return redirect(p + '/');
    view('genre', parts[1]);
    return html(genrePage(site, listed, genre));
  }
  if (['favourites', 'recent'].includes(parts[0]) && parts.length === 1) {
    if (!p.endsWith('/')) return redirect(p + '/' + u.search);
    view(parts[0]);
    return html(listPage(site, listed, parts[0]));
  }

  const slug = parts[1];
  // logged in, you can open drafts and hidden games too (a preview of their pages)
  const g = validSlug(slug) ? (admin ? games : listed).find(x => x.slug === slug) : null;
  if (['game', 'play', 'games', 'media'].includes(parts[0]) && !g) return notFound();

  if (parts[0] === 'game' && parts.length === 2) {
    if (!p.endsWith('/')) return redirect(p + '/');
    view('game', g.slug);
    return html(gamePage(site, listed, g, await gameBoards(env, g, { limit: 5 }).catch(() => [])));
  }
  if (parts[0] === 'play' && parts.length === 2) {
    if (g.external) return notFound();
    if (!p.endsWith('/')) return redirect(p + '/');
    view('play', g.slug);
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
  async fetch(req, env, ctx) {
    const api = new URL(req.url).pathname.startsWith('/api/');
    if (!api && req.method !== 'GET' && req.method !== 'HEAD') return new Response('Method not allowed', { status: 405 });
    try {
      return await route(req, env, ctx);
    } catch (e) {
      console.error(e);
      return new Response('Something went wrong on our side. Please try again.', { status: 500, headers: { 'content-type': 'text/plain; charset=utf-8' } });
    }
  },
};
