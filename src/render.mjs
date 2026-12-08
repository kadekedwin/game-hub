// Turns the catalog into HTML pages. Used by both the dev server (on the fly)
// and the build (written to dist/), so they always look the same.
// Design: "Clean light", laid out like the big game sites: a slim top bar, a
// small sidebar, and games as big picture-only tiles (the title shows on
// hover); everything else lives on each game's own page. Nunito, the pixel
// skull, a light sage background.
import { isListed, slugify, byOrder } from './shared.mjs';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const paras = s => esc(s).split(/\n\s*\n/).map(p => `<p>${p.replace(/\n/g, '<br>')}</p>`).join('');
const fmtDate = d => new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const host = u => { try { return new URL(u).host; } catch { return u; } };
const hue = g => [...g.slug].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
// a game without a cover image gets a flat poster: one of 8 colour pairs, its initials, genre and title
const ncArt = (slug, title) => {
  const words = String(title || '').trim().split(/\s+/).filter(w => /[\p{L}\p{N}]/u.test(w));
  const first = w => [...w.replace(/^[^\p{L}\p{N}]+/u, '')][0] || '';
  return { n: [...slug].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7) % 8, mono: (words.length > 1 ? first(words[0]) + first(words[1]) : first(words[0] || '?')).toUpperCase() };
};
const isNew = g => (Date.now() - Date.parse(g.released + 'T00:00:00Z')) / 864e5 < 30;
const canPlay = g => g.playable && g.status !== 'maintenance';
const json = v => JSON.stringify(v).replace(/</g, '\\u003c');

export const url = {
  home: () => '/',
  game: g => `/game/${g.slug}/`,
  play: g => (g.external ? g.external : `/play/${g.slug}/`),
  files: g => `/games/${g.slug}/`,
  media: (g, file) => `/media/${g.slug}/${encodeURIComponent(file)}?v=${g.version}`,
};
const target = g => (g.external ? ' target="_blank" rel="noopener"' : '');

// ---------- the logo: a 12×12 pixel skull ----------
const BONE = 'M3 0h6v1h-6zM1 1h10v1h-10zM0 2h12v1h-12zM0 3h12v1h-12zM0 4h1v1h-1zM4 4h4v1h-4zM11 4h1v1h-1zM0 5h1v1h-1zM4 5h4v1h-4zM11 5h1v1h-1zM0 6h1v1h-1zM4 6h4v1h-4zM11 6h1v1h-1zM0 7h5v1h-5zM7 7h5v1h-5zM1 8h4v1h-4zM7 8h4v1h-4zM2 9h8v1h-8zM2 10h2v1h-2zM5 10h2v1h-2zM8 10h2v1h-2zM2 11h8v1h-8z';
const EYES = 'M3 6h1v1h-1zM8 6h1v1h-1z';
export const skull = (size, bone = '#fff8f0') => `<svg class="skull" viewBox="-0.5 -0.5 13 13" width="${size}" height="${size}" shape-rendering="crispEdges" aria-hidden="true"><path fill="${bone}" d="${BONE}"/><path class="eyes" d="${EYES}"/></svg>`;

// ---------- icons (stroke, 24 grid) ----------
const ICONS = {
  heart: '<path d="M12 20s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7.2a4.3 4.3 0 0 1 7.5 2.6C19.5 15.4 12 20 12 20z"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/>',
  dice: '<rect x="3.5" y="3.5" width="17" height="17" rx="4.5"/><circle class="pip" cx="8.5" cy="8.5" r="1.3"/><circle class="pip" cx="12" cy="12" r="1.3"/><circle class="pip" cx="15.5" cy="15.5" r="1.3"/>',
  play: '<path d="M7 4.5v15l12.5-7.5z" fill="currentColor" stroke="none"/>',
  chevron: '<path d="m9 6 6 6-6 6"/>',
  back: '<path d="M19 12H5M11 6l-6 6 6 6"/>',
  reload: '<path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3"/><path d="M19.5 4.5v4h-4"/>',
  expand: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
  home: '<path d="M4 11.2 12 4.8l8 6.4V19a1 1 0 0 1-1 1h-4.6v-5.2H9.6V20H5a1 1 0 0 1-1-1z"/>',
  grid: '<rect x="4" y="4" width="6.6" height="6.6" rx="1.8"/><rect x="13.4" y="4" width="6.6" height="6.6" rx="1.8"/><rect x="4" y="13.4" width="6.6" height="6.6" rx="1.8"/><rect x="13.4" y="13.4" width="6.6" height="6.6" rx="1.8"/>',
  trophy: '<path d="M8 4.5h8V10a4 4 0 0 1-8 0z"/><path d="M8 6.5H5.2v1.2A3.3 3.3 0 0 0 8.4 11M16 6.5h2.8v1.2a3.3 3.3 0 0 1-3.2 3.3M12 14v3.5M8.5 20h7"/>',
  clock: '<circle cx="12" cy="12" r="8"/><path d="M12 8v4.4l2.8 1.8"/>',
  menu: '<path d="M4.5 7h15M4.5 12h15M4.5 17h15"/>',
  tag: '<path d="M4 4.5h7.2l8.3 8.3-6.7 6.7-8.8-8.6z"/><circle cx="8.6" cy="9" r="1.4"/>',
  shield: '<path d="M12 3.5 19 6v5.5c0 4.3-3 7.6-7 9-4-1.4-7-4.7-7-9V6z"/>',
  doc: '<path d="M7 3.5h7.5L19 8v12.5H7z"/><path d="M14 3.5V8h5M10 12.5h6M10 16h6"/>',
  info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5.5M12 7.6v.2"/>',
  lock: '<rect x="5" y="10.5" width="14" height="10" rx="2.5"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5"/>',
};
export const ic = (name, size = 20) => `<svg class="ic" viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;

function cover(g, cls = 'img') {
  if (g.cover) return `<img class="${cls}" src="${url.media(g, g.cover)}" alt="" loading="lazy">`;
  // no cover yet: a generated one in the game's own colour, with its title
  const a = ncArt(g.slug, g.title);
  return `<div class="${cls} nocover nc-${a.n}" role="img" aria-label="${esc(g.title)}"><span class="nc-title">${esc(g.title)}</span></div>`;
}
const favBtn = (g, cls = 'fav') => `<button class="${cls}" type="button" data-fav="${g.slug}" aria-pressed="false" aria-label="Add ${esc(g.title)} to favourites" title="Favourite">${ic('heart', 18)}</button>`;
function playBtn(g, cls = 'btn green', label = 'Play') {
  if (g.status === 'maintenance') return `<span class="${cls} disabled" aria-disabled="true">Back soon</span>`;
  if (!g.playable) return `<span class="${cls} disabled" aria-disabled="true">Coming soon</span>`;
  return `<a class="${cls}" href="${esc(url.play(g))}"${target(g)} data-play="${g.slug}">${ic('play', 15)}<span>${label}${g.external ? ' ↗' : ''}</span></a>`;
}
const pills = (list, cls = 'pill') => list.map(x => `<span class="${cls}">${esc(x)}</span>`).join('');
const statusPill = g => g.status === 'maintenance' ? '<span class="pill warn">Back soon</span>'
  : g.status === 'draft' ? '<span class="pill dark">Draft</span>' : g.status === 'hidden' ? '<span class="pill dark">Hidden</span>' : '';

// ---------- pieces ----------
export function card(g, size = '') {
  return `<article class="gcard ${size} ${g.status === 'maintenance' ? 'off' : ''}" data-slug="${g.slug}" data-genres="${esc(g.genres.join('|').toLowerCase())}" data-text="${esc([g.title, g.tagline, ...g.genres, ...g.tags].join(' ').toLowerCase())}">
    <a class="gthumb" href="${url.game(g)}" aria-label="${esc(g.title)}">${cover(g)}${statusPill(g)}<span class="gname"><b>${esc(g.title)}</b>${size === 'big' && g.tagline ? `<small>${esc(g.tagline)}</small>` : ''}</span></a>
    ${favBtn(g)}
  </article>`;
}

const clientData = games => json(games.map(g => ({
  slug: g.slug, title: g.title, genres: g.genres, game: url.game(g),
  play: canPlay(g) ? url.play(g) : '', external: !!g.external, card: card(g),
})));

function layout({ site, title, desc, body, page, image }) {
  const full = title ? `${title} · ${site.title}` : `${site.title} · ${site.tagline}`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#eef1ec">
<title>${esc(full)}</title>
<meta name="description" content="${esc(desc || site.tagline)}">
<meta property="og:title" content="${esc(full)}">
<meta property="og:description" content="${esc(desc || site.tagline)}">
${image ? `<meta property="og:image" content="${esc(image)}">` : ''}
<link rel="icon" href="/_hub/logo.svg" type="image/svg+xml">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Nunito:wght@500;600;700;800;900&display=swap">
<link rel="stylesheet" href="/_hub/site.css">
<script src="/_hub/site.js" defer></script>
<script src="/_hub/account.js" defer></script>
</head>
<body class="page-${page}">
${body}
</body>
</html>
`;
}

function topbar(site) {
  return `<header class="hub-top">
  <button class="hub-btn hub-menu" type="button" data-menu aria-controls="side" aria-expanded="false" aria-label="Menu">${ic('menu', 22)}</button>
  <a class="hub-word" href="/">${esc(site.title)}</a>
  <form class="search" action="/" role="search">
    ${ic('search', 18)}<label class="sr" for="q">Search games</label>
    <input id="q" name="q" type="search" placeholder="Search games" autocomplete="off">
  </form>
  <button class="hub-btn surprise" type="button" data-surprise title="Surprise me: a random game" aria-label="Surprise me">${ic('dice', 21)}</button>
  <span class="acct" data-account></span>
</header>`;
}

function sidebar(site, games, active) {
  const link = (href, icon, label, key) => `<a href="${href}" data-tip="${label}"${active === key ? ' class="on" aria-current="page"' : ''}>${ic(icon, 22)}<span>${label}</span></a>`;
  const genres = [...new Set(games.flatMap(g => g.genres))].sort();
  const inGenre = active.startsWith('genre:');
  return `<aside class="rail" id="side">
  <a class="rail-logo" href="/" aria-label="${esc(site.title)} home"><span class="brand-tile">${skull(24)}</span><b>${esc(site.title)}</b></a>
  <nav class="rail-nav" aria-label="Main">
    ${link('/', 'home', 'Home', 'home')}${link('/rankings/', 'trophy', 'Rankings', 'rankings')}${link('/favourites/', 'heart', 'Favourites', 'favourites')}${link('/recent/', 'clock', 'Recently played', 'recent')}
    ${genres.length ? `<div class="rail-gwrap"><button type="button" class="rail-genres${inGenre ? ' on' : ''}" data-genres aria-expanded="false" aria-controls="genre-pop" data-tip="Genres">${ic('tag', 22)}<span>Genres</span></button>
    <div class="genre-pop" id="genre-pop"><span class="side-h">Genres</span>${genres.map(x => `<a href="/genre/${slugify(x)}/"${active === 'genre:' + slugify(x) ? ' class="on" aria-current="page"' : ''}>${esc(x)}</a>`).join('')}</div></div>` : ''}
  </nav>
  <div class="rail-end">
    <a href="/about/" data-tip="About"${active === 'about' ? ' class="on"' : ''}>${ic('info', 22)}<span>About</span></a>
    <a href="/privacy/" data-tip="Privacy"${active === 'privacy' ? ' class="on"' : ''}>${ic('shield', 22)}<span>Privacy</span></a>
    <a href="/terms/" data-tip="Terms"${active === 'terms' ? ' class="on"' : ''}>${ic('doc', 22)}<span>Terms</span></a>
    <small class="rail-foot">© ${new Date().getFullYear()} ${esc(site.title)}${site.author ? ` · by ${esc(site.author)}` : ''}</small>
  </div>
</aside>
<div class="side-shade" data-menu aria-hidden="true"></div>`;
}

function shell({ site, games, active, main }) {
  const listed = games.filter(isListed);
  return `<div class="hub">
${sidebar(site, listed, active)}
<div class="hub-col">
${topbar(site)}
<main class="main" id="main">
${main}
</main>
</div>
</div>
<script type="application/json" id="catalog">${clientData(listed)}</script>`;
}

// ---------- rankings ----------
const nameHue = n => [...String(n)].reduce((h, c) => (h * 31 + c.codePointAt(0)) % 360, 11);
const avatar = n => `<span class="rk-av" style="--h:${nameHue(n)}" aria-hidden="true">${esc([...String(n).trim()][0] || '?').toUpperCase()}</span>`;
const pos = r => `<span class="rk-pos ${r <= 3 ? 'm' + r : ''}">${r}</span>`;
// one row; `sub` = a small second line
const who = r => (r.user ? `href="/@${esc(r.user)}" title="@${esc(r.user)}"` : '');
const rkRow = (r, score, sub = '') => `<li class="rk-row" data-rank="${r.rank}">${pos(r.rank)}<a class="rk-who" ${who(r)}>${avatar(r.name)}<span class="rk-name"><b>${esc(r.name)}</b>${sub ? `<small>${sub}</small>` : ''}</span></a><span class="rk-score">${score}</span></li>`;
// the top three on a podium (2 · 1 · 3), then the rest as a list
function podium(rows, score, board) {
  const at = n => rows.find(r => r.rank === n);
  const step = n => { const r = at(n); return r ? `<div class="pd pd${n}" data-rank="${n}"><a class="pd-who" ${who(r)}>${avatar(r.name)}<b>${esc(r.name)}</b></a><span class="pd-score">${score(r)}</span><span class="pd-block"><span>${n}</span></span></div>` : `<div class="pd pd${n} empty"><span class="pd-block"><span>${n}</span></span></div>`; };
  return `<div class="podium" data-board="${esc(board)}" aria-label="Top three">${step(2)}${step(1)}${step(3)}</div>`;
}
const noRanks = (what = 'Nobody is ranked yet') => `<div class="rk-empty">${skull(44, '#12232b')}<b>${what}</b><span class="muted">Sign in and play: the best scores show up here.</span></div>`;
const points = n => `${n.toLocaleString('en-US')} <small>pts</small>`;
const meBox = (scope, board = '') => `<div class="rk-me" data-rank-me="${esc(scope)}"${board ? ` data-board="${esc(board)}"` : ''}><span class="muted">Checking your spot…</span></div>`;

export function rankingsPage(site, all, { rows, games }) {
  const main = `<section class="page-head">
    <h1>Rankings</h1>

  </section>
  <section class="row">
    <div class="card rk-main">
      <div class="card-head"><h2>Champions</h2><span class="muted">Points from every game's ranking</span></div>
      ${rows.length ? `${podium(rows, r => points(r.points), 'hub')}
        ${rows.length > 3 ? `<ol class="rk-list" data-board="hub">${rows.slice(3, 50).map(r => rkRow(r, points(r.points), r.games.map(x => `#${x.rank} ${esc(x.title)}`).join(' · '))).join('')}</ol>` : ''}` : noRanks()}
    </div>
    <aside class="card rk-side">
      <h2>Your spot</h2>
      ${meBox('hub')}
      <p class="muted">Top 100 in a game earns points: #1 gets 100, #100 gets 1.</p>
    </aside>
  </section>
  ${games.length ? `<section class="shelf"><div class="shelf-head"><h2>Game rankings</h2></div>
    <div class="rk-games">${games.map(({ g, board }) => `<article class="card rk-game">
      <a class="rk-gart" href="/rankings/${g.slug}/">${cover(g)}</a>
      <div class="rk-ghead"><h3><a href="/rankings/${g.slug}/">${esc(g.title)}</a></h3><span class="muted">${esc(board.title)}</span></div>
      ${board.rows.length ? `<ol class="rk-list small">${board.rows.slice(0, 3).map(r => rkRow(r, esc(r.shown))).join('')}</ol>` : '<p class="muted rk-none">Nobody yet: be the first!</p>'}
      <a class="btn soft small" href="/rankings/${g.slug}/">Full ranking</a>
    </article>`).join('')}</div></section>` : ''}`;
  return layout({ site, title: 'Rankings', desc: 'The best players on ' + site.title, page: 'rankings', body: shell({ site, games: all, active: 'rankings', main }) });
}

export function gameRankingPage(site, all, g, boards, pick) {
  const b = boards.find(x => x.id === pick) || boards[0];
  const main = `
  <nav class="crumbs" aria-label="Breadcrumb"><a href="/">Home</a>${ic('chevron', 14)}<a href="/rankings/">Rankings</a>${ic('chevron', 14)}<span aria-current="page">${esc(g.title)}</span></nav>
  <section class="card rk-head">
    <a class="rk-head-art" href="${url.game(g)}" aria-label="${esc(g.title)}">${cover(g)}</a>
    <div class="rk-head-text">
      <h1>${esc(g.title)} rankings</h1>
      ${boards.length > 1 ? `<nav class="chips" aria-label="Rankings">${boards.map(x => `<a class="chip${x === b ? ' on' : ''}" href="?board=${x.id}"${x === b ? ' aria-current="page"' : ''}>${esc(x.title)}</a>`).join('')}</nav>` : `<p class="muted">${esc(b.title)}</p>`}
    </div>
    ${playBtn(g, 'btn green', 'Play')}
  </section>
  <section class="row">
    <div class="card rk-main">
      <div class="card-head"><h2>${esc(b.title)}</h2>${b.about ? `<span class="muted">${esc(b.about)}</span>` : ''}</div>
      ${b.rows.length ? `${podium(b.rows, r => esc(r.shown), b.id)}
        ${b.rows.length > 3 ? `<ol class="rk-list" data-board="${b.id}">${b.rows.slice(3).map(r => rkRow(r, esc(r.shown))).join('')}</ol>` : ''}` : noRanks('Nobody is on this ranking yet')}
    </div>
    <aside class="card rk-side">
      <h2>Your spot</h2>
      ${meBox(g.slug, b.id)}
      <p class="muted">Your best score counts.</p>
    </aside>
  </section>`;
  return layout({ site, title: `${g.title} rankings`, desc: `The best ${g.title} players on ${site.title}`, page: 'rankings', body: shell({ site, games: all, active: 'rankings', main }) });
}

// ---------- home ----------
// the featured game first, then the order set in the admin's games list
const newestFirst = games => [...games].sort(byOrder);
// the grid the search box filters (id="all")
const gameGrid = games => `<section class="shelf">
    <div class="grid" id="all">${games.map(g => card(g)).join('')}</div>
    <p class="empty-note" data-none hidden>No games match your search.</p>
  </section>`;

// Home: the featured game (★ in the admin) is always the big tile at the top
// left; the other games follow the order set in the admin (drag the games
// list): the first two sit beside it, the rest follow below.
// Big catalogs also get rows (Popular this week, New, genres) in between.
// The grid below holds every game, so the search can find any of them; the
// three at the top are just hidden there until you search.
export function homePage(site, all, { popular = {} } = {}) {
  const games = newestFirst(all.filter(isListed));
  const n = games.length;
  if (!n) return layout({ site, page: 'home', body: shell({ site, games: all, active: 'home', main: `<section class="card empty"><h2>No games yet</h2><p class="muted">Add one in the admin.</p></section>` }) });
  const byNew = [...games].sort((a, b) => b.released.localeCompare(a.released));
  const pop = games.filter(g => popular[g.slug]).sort((a, b) => popular[b.slug] - popular[a.slug]);
  const top = games.slice(0, 3);
  const rest = games.filter(g => !top.includes(g));
  const row = (title, list, more = '', ranked = false) => (list.length ? `<section class="shelf" data-row>
    <div class="shelf-head"><h2>${esc(title)}</h2>${more ? `<a class="see-all" href="${more}">View more ${ic('chevron', 15)}</a>` : ''}</div>
    <div class="rowscroll${ranked ? ' ranked' : ''}">${list.map((g, k) => (ranked ? `<div class="rk-tile"><span class="rk-num" aria-hidden="true">${k + 1}</span>${card(g)}</div>` : card(g))).join('')}</div>
  </section>` : '');
  const genres = [...new Set(games.flatMap(g => g.genres))].sort().map(x => [x, byNew.filter(g => g.genres.includes(x))]).filter(([, l]) => l.length >= 4);
  const big = n > 12;
  const main = `<section class="intro" data-hero>
    <h1>${esc(site.title)}</h1>
    <p>Free browser games · play instantly</p>
  </section>
  <section class="hero h${top.length}" data-hero>${top.map((g, k) => card(g, k === 0 ? 'big' : '')).join('')}</section>
  ${big ? [pop.length >= 3 ? row('Popular this week', pop.slice(0, 10), '', true) : '', row('New', byNew.slice(0, 12)),
    ...genres.map(([x, l]) => row(x, l.slice(0, 12), `/genre/${slugify(x)}/`))].join('') : ''}
  <section class="shelf${rest.length ? '' : ' only-search'}">
    ${big ? '<div class="shelf-head"><h2>All games</h2></div>' : ''}
    <div class="grid" id="all">${games.map(g => card(g, top.includes(g) ? 'in-top' : '')).join('')}</div>
    <p class="empty-note" data-none hidden>No games match your search.</p>
  </section>`;
  return layout({ site, page: 'home', desc: `${site.title}: free browser games. Play right away, no download and no account needed.`, body: shell({ site, games: all, active: 'home', main }) });
}

// ---------- one genre ----------
export function genrePage(site, all, genre) {
  const games = newestFirst(all.filter(g => isListed(g) && g.genres.includes(genre)));
  const main = `<section class="page-head">
    <h1>${esc(genre)} <span class="count">${games.length}</span></h1>
  </section>
  ${gameGrid(games)}`;
  return layout({ site, title: `${genre} games`, desc: `Free ${genre.toLowerCase()} games on ${site.title}`, page: 'genre', body: shell({ site, games: all, active: 'genre:' + slugify(genre), main }) });
}

// ---------- favourites / recently played (filled in by the browser) ----------
export function listPage(site, all, kind) {
  const fav = kind === 'favourites';
  const main = `<section class="page-head">
    <h1>${fav ? 'Favourites' : 'Recently played'}</h1>
    <p class="muted">${fav ? 'Games you marked with a heart.' : 'Games you played on this device, most recent first.'}</p>
  </section>
  <section class="shelf">
    <div class="grid" data-list="${kind}"></div>
    <div class="card empty-card" data-list-empty hidden>
      ${skull(56, '#12232b')}
      <h2>${fav ? 'No favourites yet' : 'Nothing played yet'}</h2>
      <p class="muted">${fav ? `Tap the ${ic('heart', 15)} on any game to keep it here.` : 'Games you play show up here so you can jump back in.'}</p>
      <a class="btn green" href="/">Browse games</a>
    </div>
  </section>`;
  return layout({ site, title: fav ? 'Favourites' : 'Recently played', page: kind, body: shell({ site, games: all, active: kind, main }) });
}

// ---------- game page ----------
export function gamePage(site, all, g, boards = []) {
  const listed = all.filter(isListed);
  const more = listed.filter(x => x.slug !== g.slug)
    .map(x => ({ x, s: x.genres.filter(k => g.genres.includes(k)).length + x.tags.filter(k => g.tags.includes(k)).length * 0.5 }))
    .sort((a, b) => b.s - a.s).slice(0, 8).map(o => o.x);
  const top = boards[0];
  const main = `
  <div class="gp${more.length ? '' : ' solo'}">
    <div class="gp-main">
      <section class="gp-stage">
        ${canPlay(g) ? `<a class="gp-art" href="${esc(url.play(g))}"${target(g)} aria-label="Play ${esc(g.title)}">${cover(g)}<span class="gp-play">${ic('play', 26)}<b>Play now</b></span></a>` : `<div class="gp-art">${cover(g)}</div>`}
        <div class="gp-bar">
          <div class="gp-title">
            <h1>${esc(g.title)}</h1>
            <p>${g.genres.map(esc).join(' · ')}${isNew(g) && g.status === 'published' ? ' <span class="pill teal">New</span>' : ''}${statusPill(g) ? ' ' + statusPill(g) : ''}</p>
          </div>
          <div class="actions">${favBtn(g, 'fav square')}${canPlay(g) ? '' : playBtn(g, 'btn green', 'Play')}</div>
        </div>
        ${g.status === 'maintenance' ? '<p class="notice">This game is being updated. Check back soon!</p>' : ''}
      </section>
      <div class="gp-info">
        ${top ? `<section class="card rk-top">
          <div class="card-head"><h2>Top players</h2><a class="see-all" href="/rankings/${g.slug}/">All ${ic('chevron', 15)}</a></div>
          <p class="muted">${esc(top.title)}</p>
          ${top.rows.length ? `<ol class="rk-list small" data-board="${top.id}">${top.rows.slice(0, 5).map(r => rkRow(r, esc(r.shown))).join('')}</ol>` : '<p class="rk-none">Nobody is ranked yet: be the first!</p>'}
          ${meBox(g.slug, top.id)}
        </section>` : ''}
        <section class="card myplay" data-mine="${g.slug}">
          <h2>Your play</h2>
          <dl class="facts">
            <dt>Playtime</dt><dd data-m="time">0m</dd>
            <dt>Sessions</dt><dd data-m="sessions">0</dd>
            <dt>Last played</dt><dd><span data-m="last">Never</span> <small class="muted" data-m="lastday"></small></dd>
          </dl>
          <span class="sr" data-m="since"></span>
        </section>
        <section class="card">
          <h2>Details</h2>
          <dl class="facts">
            <dt>Released</dt><dd>${fmtDate(g.released + 'T00:00:00Z')}</dd>
            ${g.builtAt ? `<dt>Updated</dt><dd>${fmtDate(g.builtAt)}</dd>` : ''}
            <dt>Plays in</dt><dd>${g.external ? esc(host(g.external)) : 'Your browser'}</dd>
          </dl>
        </section>
        </div>
      <section class="card about">
        ${g.tagline ? `<p class="lead">${esc(g.tagline)}</p>` : ''}
        ${g.description ? paras(g.description) : ''}
        <h2>How to play</h2>
        ${g.controls ? paras(g.controls) : '<p>Press Play and follow the in-game tips.</p>'}
        ${g.tags.length ? `<div class="pills">${pills(g.tags)}</div>` : ''}
      </section>
      ${g.screenshots.length ? `<section class="shelf"><div class="shelf-head"><h2>Screenshots</h2></div>
        <div class="shots" data-gallery>${g.screenshots.map((s, i) => `<a href="${url.media(g, s)}" data-shot="${i}" aria-label="Open screenshot ${i + 1}"><img src="${url.media(g, s)}" alt="${esc(g.title)} screenshot ${i + 1}" loading="lazy"></a>`).join('')}</div></section>` : ''}
    </div>
    ${more.length ? `<aside class="gp-more"><h2>More like this</h2><div class="gp-more-list">${more.map(x => card(x)).join('')}</div></aside>` : ''}
  </div>`;
  return layout({ site, title: g.title, desc: g.tagline, page: 'game', image: g.cover ? url.media(g, g.cover) : '', body: shell({ site, games: all, active: '', main }) });
}

// ---------- play ----------
export function playPage(site, g) {
  const ok = g.status !== 'maintenance' && g.hasBuild;
  const body = `<div class="play-bar">
    <a class="pb-btn" href="${url.game(g)}" title="Back" aria-label="Back to ${esc(g.title)}">${ic('back', 19)}</a>
    <a class="brand-tile small" href="/" aria-label="${esc(site.title)} home">${skull(22)}</a>
    <span class="ptitle">${esc(g.title)}</span>
    <span class="grow"></span>
    ${ok ? `<button class="pb-btn" type="button" data-act="reload" title="Restart" aria-label="Restart">${ic('reload', 18)}</button><button class="pb-btn" type="button" data-act="full" title="Full screen" aria-label="Full screen">${ic('expand', 18)}</button>` : ''}
    <span class="acct on-dark" data-account></span>
    <a class="btn small light" href="/">More games</a>
  </div>
  ${ok ? `<iframe id="game" src="${url.files(g)}" title="${esc(g.title)}" allow="autoplay; fullscreen; gamepad" allowfullscreen></iframe>`
    : `<div class="play-off"><div>${cover(g)}<h1>${esc(g.title)}</h1><p>${g.status === 'maintenance' ? 'This game is being updated. Back soon!' : 'This game isn’t available yet.'}</p><a class="btn green" href="/">See other games</a></div></div>`}
  <script>window.__GAME__ = ${json({ slug: g.slug, title: g.title })};</script>`;
  return layout({ site, title: `Play ${g.title}`, desc: g.tagline, body, page: 'play' });
}

// ---------- a player's public page (/@username) ----------
// only what other players may see; account.js adds "this is you" for the owner
const monthYear = iso => new Date(iso).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
export function playerPage(site, all, pp) {
  const kpi = (label, value) => `<div class="pf-kpi"><small>${label}</small><b>${value}</b></div>`;
  const best = pp.places[0];
  const places = !pp.shown
    ? `<div class="pf-empty"><span class="pf-empty-ic">${ic('lock', 22)}</span><b>Rankings hidden</b><span>${esc(pp.name)} keeps their ranking places private.</span></div>`
    : pp.places.length
      ? `<ul class="pf-rlist pp-places">${pp.places.map(x => `<li><a href="/rankings/${x.slug}/?board=${esc(x.board)}">
          <span class="rk-pos ${x.rank <= 3 ? 'm' + x.rank : ''}">#${x.rank}</span>
          <span class="pp-game">${x.cover ? `<img src="${esc(x.cover)}" alt="" loading="lazy">` : ''}<span><b>${esc(x.game)}</b><small>${esc(x.title)}</small></span></span>
          <span class="rk-score">${esc(x.shown)}</span></a></li>`).join('')}</ul>`
      : `<div class="pf-empty"><span class="pf-empty-ic">${ic('trophy', 22)}</span><b>No ranking places yet</b><span>Their best scores show up here once they play.</span></div>`;
  const main = `<div class="profile pp" data-pp="${esc(pp.username)}">
    <section class="card pf-head">
      <span class="pf-avatar pp-av" style="--h:${nameHue(pp.name)}" aria-hidden="true">${esc(([...pp.name.trim()][0] || '?').toUpperCase())}</span>
      <div class="pf-who">
        <h1>${esc(pp.name)}</h1>
        <p class="pp-handle">@${esc(pp.username)}</p>
        <p class="pf-meta"><span>Joined ${esc(monthYear(pp.joined))}</span>${pp.shown && pp.places.length ? `<span>On ${pp.places.length} ranking${pp.places.length === 1 ? '' : 's'}</span>` : ''}</p>
      </div>
      <div class="pp-own" data-pp-own hidden></div>
    </section>
    ${pp.shown && pp.places.length ? `<div class="pf-kpis pp-kpis">
      ${kpi('Champions', pp.hub ? `#${pp.hub.rank}` : '—')}
      ${kpi('Points', pp.hub ? pp.hub.points.toLocaleString('en-US') : '0')}
      ${kpi('Best place', `#${best.rank}`)}
    </div>` : ''}
    <section class="card">
      <div class="pf-sec-head"><h2>Ranking places</h2><a class="see-all" href="/rankings/">All rankings ›</a></div>
      ${places}
    </section>
  </div>`;
  return layout({ site, title: `${pp.name} (@${pp.username})`, desc: `${pp.name} on ${site.title}`, page: 'player', body: shell({ site, games: all, active: '', main }) });
}

// filled in by account.js for the signed-in player (nothing personal is in the HTML)
export function profilePage(site, all = []) {
  const main = `<div class="profile" data-profile><section class="card"><p class="muted">Loading your profile…</p></section></div>`;
  return layout({ site, title: 'Your profile', page: 'profile', body: shell({ site, games: all, active: '', main }) });
}

// how to reach the owner (site.json "contact"): shown on the legal pages
const contactLine = site => (site.contact ? `<a href="mailto:${esc(site.contact)}">${esc(site.contact)}</a>` : 'the support email shown on Google’s sign-in screen');
const UPDATED = '8 December 2026';

// ---------- about: what the site is, and how Google sign-in is used ----------
export function aboutPage(site, all = []) {
  const listed = all.filter(isListed);
  const main = `<section class="card prose legal">
    <h1>About ${esc(site.title)}</h1>
    <p class="lead">${esc(site.title)} is a free website for playing small browser games${site.author && !site.title.includes(site.author) ? ` made by ${esc(site.author)}` : ''}.</p>
    <h2>What you can do</h2>
    <ul>
      <li>Play every game for free, right in your browser: no download, no payment and no account needed.${listed.length ? ` Games include ${listed.slice(0, 3).map(g => esc(g.title)).join(', ')}.` : ''}</li>
      <li>Browse the games, read about them, and see the public rankings, without signing in.</li>
      <li>Optionally sign in with Google to keep your game progress in an account, continue on any device, and appear on the rankings under a nickname.</li>
    </ul>
    <h2>How Google sign-in is used</h2>
    <p>Signing in is optional. ${esc(site.title)} asks Google only for the basic <code>openid</code>, <code>email</code> and <code>profile</code> scopes and receives just your name, email address, profile picture and Google account ID. They are used only to run your account: to save and load your game progress and to show your nickname on the rankings. Your email address is never shown to other players.</p>
    <h2>No AI, no ads, no selling</h2>
    <p>${esc(site.title)} does not use AI and does not create, edit or generate images of people or any other content from your data. Google user data is never used for AI or machine learning, never used for advertising, and never sold or shared, as required by the Google API Services User Data Policy, including its Limited Use requirements.</p>
    <h2>More</h2>
    <p>Read the <a href="/privacy/">Privacy Policy</a> and the <a href="/terms/">Terms of Service</a>, or <a href="/">start playing</a>.</p>
  </section>`;
  return layout({ site, title: 'About', desc: `${site.title}: free browser games${site.author ? ` by ${site.author}` : ''}. Play instantly, no account needed.`, page: 'about', body: shell({ site, games: all, active: 'about', main }) });
}

// ---------- terms of service ----------
export function termsPage(site, all = []) {
  const main = `<section class="card prose">
    <h1>Terms of Service</h1>
    <p class="muted">Effective ${UPDATED}. The short version: the games are free, play fair, be kind, and we can't promise the site is always perfect.</p>
    <h2>Using ${esc(site.title)}</h2>
    <p>${esc(site.title)} is a free collection of browser games${site.author ? ` made by ${esc(site.author)}` : ''}. You can play as a guest or sign in with Google. By using the site you agree to these terms; if you don't, please don't use it.</p>
    <h2>Your account and Google sign-in</h2>
    <p>Signing in is optional and uses “Sign in with Google”. We only receive your name, email address, profile picture and Google account ID, and use them only to run your account, as described in the <a href="/privacy/">Privacy Policy</a>. We never post anything on your behalf, and Google user data is never sold, used for advertising, or used to train or power AI. Signing in is optional. You're responsible for what happens with your account, so keep your Google account safe. You can delete your account at any time from <b>Your profile</b>; that erases its progress, as described in the <a href="/privacy/">Privacy</a> page.</p>
    <h2>Playing fair</h2>
    <p>Please don't cheat, edit your saves or scores, use bots or scripts, look for ways around the save rules, or try to break or overload the site. Progress that breaks a game's rules isn't saved, and players who cheat can be hidden from the rankings or have their account removed.</p>
    <h2>Names and usernames</h2>
    <p>Your username and the name you choose are shown to other players, on the rankings and your public page. You can change your username once a week. Don't use a name or username that is offensive, impersonates someone, or contains personal details like an email address or phone number. Names like that can be reset without notice.</p>
    <h2>The games and the site</h2>
    <p>The games, their art, music and code belong to their creator. You may play them here and share links to them, but not copy, resell or republish them elsewhere. Games can be updated, changed or taken down at any time, and rankings or progress may occasionally need to be corrected or reset.</p>
    <h2>No guarantees</h2>
    <p>${esc(site.title)} is provided as it is, for free. We do our best to keep it running and your progress safe, but we can't guarantee the site will always be available or free of errors, and we aren't liable for lost progress or any other loss from using it, as far as the law allows.</p>
    <h2>Changes</h2>
    <p>These terms may change as the site grows. If they change in a meaningful way, the date at the top will change too; continuing to use the site means you accept the new terms.</p>
    <h2>Contact</h2>
    <p>Questions about these terms: ${contactLine(site)}.</p>
  </section>`;
  return layout({ site, title: 'Terms of Service', page: 'terms', body: shell({ site, games: all, active: 'terms', main }) });
}

export function privacyPage(site, all = []) {
  const main = `<section class="card prose legal">
    <h1>Privacy Policy</h1>
    <p class="muted">Effective ${UPDATED}. This policy explains what ${esc(site.title)} (${esc(site.title)} at play.kadekedwin.my.id${site.author ? `, made by ${esc(site.author)}` : ''}) collects, why, how long it is kept, who can see it, and how you can delete it.</p>

    <h2>1. What ${esc(site.title)} is</h2>
    <p>${esc(site.title)} is a free website for playing small browser games. You can play without an account. Signing in with Google is optional and is used only to keep your game progress in an account, so you can continue on any device and appear on the public rankings.</p>

    <h2>2. Information we collect</h2>
    <h3>a. When you sign in with Google</h3>
    <p>We use Google Sign-In with the basic scopes <code>openid</code>, <code>email</code> and <code>profile</code>. From Google we receive only:</p>
    <ul>
      <li>your <b>name</b>,</li>
      <li>your <b>email address</b>,</li>
      <li>your <b>profile picture</b> (its address at Google),</li>
      <li>your <b>Google account ID</b> (a number that identifies your Google account to us).</li>
    </ul>
    <p>We do not receive your Google password, contacts, files, emails or anything else from your Google account, and we never post anything on your behalf.</p>
    <h3>b. What you create while playing</h3>
    <ul>
      <li><b>Game progress</b> for each game (for example the day and money in a café game, or your best wave), and earlier saves you can restore.</li>
      <li><b>Ranking scores</b>: your best result in each game's rankings.</li>
      <li>A <b>username</b> (your @handle, picked at random when you sign up; you can change it), a <b>name</b> to show if you choose one, and whether you want to appear on the rankings.</li>
      <li>If you are signed in: your <b>favourites</b> and <b>playtime</b>, so they follow you to other devices.</li>
    </ul>
    <h3>c. When you play as a guest</h3>
    <p>Your game progress is kept on our server and linked to a random, anonymous ID stored in a cookie on your browser. It contains no name or email. Favourites, playtime and game settings stay in your own browser (its local storage) and are not sent to us.</p>
    <h3>d. Visit counts</h3>
    <p>To know which games are played, we count page views per day. To count unique visitors without tracking anyone, we combine the visitor's IP address and browser type with a secret that changes every day and keep only the resulting code; the IP address itself is not stored, and the code can't be linked across days. Our hosting provider, Cloudflare, processes IP addresses to deliver and protect the website.</p>

    <h2>3. How we use it</h2>
    <ul>
      <li>To sign you in and show you your own name, email and picture on your profile.</li>
      <li>To save, load and restore your game progress, on any device you sign in on.</li>
      <li>To show the public rankings and your public page (<code>/@username</code>), under your chosen name or your username.</li>
      <li>To check that saved progress follows each game's rules (to stop cheating), and to keep the site working and secure.</li>
    </ul>
    <p>We do <b>not</b> use your information for advertising, we do not sell it, we do not build profiles of you, and we do not use it for any automated decisions about you.</p>

    <h2>4. Google user data</h2>
    <p>${esc(site.title)}'s use and transfer of information received from Google APIs adheres to the <a href="https://developers.google.com/terms/api-services-user-data-policy" target="_blank" rel="noopener">Google API Services User Data Policy</a>, including the Limited Use requirements. Google user data is used only to provide the sign-in and account features described above. It is never sold, never used for advertising, never shared with anyone except as described in section 5, never read by people (except when you ask us for help or the law requires it), and never used to develop, train or improve AI or machine-learning models or to generate any content.</p>

    <h2>5. Who can see it and who we share it with</h2>
    <ul>
      <li><b>Other players</b> see only your username, the name you chose (if any) and the month you joined, on the rankings and your public page; and your ranking places and scores, only if you're on the rankings. <b>Your email address, Google name and picture, game progress and playtime are never shown to other players.</b></li>
      <li><b>The site's administrator</b> can see account details (name, email, progress) to run the site and to remove cheating or abuse.</li>
      <li><b>Cloudflare</b> hosts the website, its database and its file storage, and processes data on our behalf only to provide that service.</li>
      <li><b>Google</b> provides the sign-in.</li>
    </ul>
    <p>We don't share your information with anyone else, except if required by law.</p>

    <h2>6. Cookies and local storage</h2>
    <ul>
      <li><code>hub_player</code>: keeps you signed in, or links a guest browser to its progress. Needed for the site to work.</li>
      <li><code>hub_oauth</code>: used for up to 10 minutes during Google sign-in, to protect it.</li>
      <li><code>hub_admin</code>: only for the site's administrator.</li>
      <li>Your browser's local storage keeps favourites, playtime and game settings on your device.</li>
    </ul>
    <p>We use no advertising, analytics or tracking cookies, and no third-party trackers.</p>

    <h2>7. How long we keep it</h2>
    <ul>
      <li><b>Accounts</b>: until you delete your account. Deleting it erases your account, its progress, earlier saves and ranking scores straight away.</li>
      <li><b>Guest progress</b>: deleted after 400 days without playing, or after 2 days if nothing was ever saved.</li>
      <li><b>Visit counts</b>: kept only as daily totals.</li>
    </ul>

    <h2>8. Your choices and rights</h2>
    <ul>
      <li><b>Delete your account</b> at any time: sign in, open <b>Your profile</b> and choose <b>Delete my account</b>.</li>
      <li><b>Change your name or username</b> (the username once a week) or <b>hide yourself from the rankings</b> on your profile.</li>
      <li><b>Remove ${esc(site.title)}'s access to your Google account</b> at <a href="https://myaccount.google.com/permissions" target="_blank" rel="noopener">myaccount.google.com/permissions</a>.</li>
      <li>As a guest, clear this site's cookies in your browser; the progress can then no longer be reached and is deleted later.</li>
      <li>To ask for a copy of your data, a correction, or deletion, contact us (section 11).</li>
    </ul>

    <h2>9. Security</h2>
    <p>All traffic uses HTTPS. Sign-in sessions are stored only as one-way hashes, the administrator password is stored only as a salted hash, and we keep only the data listed above.</p>

    <h2>10. Children</h2>
    <p>${esc(site.title)} is not directed at children under 13, and we don't knowingly collect personal information from them. If you believe a child has created an account, contact us and we will delete it.</p>

    <h2>11. Changes and contact</h2>
    <p>If this policy changes, the date at the top changes too. Questions or requests about your data: ${contactLine(site)}.</p>
  </section>`;
  return layout({ site, title: 'Privacy Policy', desc: `How ${site.title} handles your data`, page: 'privacy', body: shell({ site, games: all, active: 'privacy', main }) });
}

export function notFoundPage(site, all = []) {
  const main = `<section class="card nf">${skull(72, '#12232b')}<h1>Game over: page not found</h1><p class="muted">It may have moved or been taken down.</p><a class="btn green" href="/">Back to all games</a></section>`;
  return layout({ site, title: 'Not found', page: 'nf', body: shell({ site, games: all, active: '', main }) });
}
