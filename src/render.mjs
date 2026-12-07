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
const rkRow = (r, score, sub = '') => `<li class="rk-row" data-rank="${r.rank}">${pos(r.rank)}${avatar(r.name)}<span class="rk-name"><b>${esc(r.name)}</b>${sub ? `<small>${sub}</small>` : ''}</span><span class="rk-score">${score}</span></li>`;
// the top three on a podium (2 · 1 · 3), then the rest as a list
function podium(rows, score, board) {
  const at = n => rows.find(r => r.rank === n);
  const step = n => { const r = at(n); return r ? `<div class="pd pd${n}" data-rank="${n}">${avatar(r.name)}<b>${esc(r.name)}</b><span class="pd-score">${score(r)}</span><span class="pd-block"><span>${n}</span></span></div>` : `<div class="pd pd${n} empty"><span class="pd-block"><span>${n}</span></span></div>`; };
  return `<div class="podium" data-board="${esc(board)}" aria-label="Top three">${step(2)}${step(1)}${step(3)}</div>`;
}
const noRanks = (what = 'Nobody is ranked yet') => `<div class="rk-empty">${skull(44, '#12232b')}<b>${what}</b><span class="muted">Sign in and play: the best scores show up here.</span></div>`;
const points = n => `${n.toLocaleString('en-US')} <small>pts</small>`;
const meBox = (scope, board = '') => `<div class="rk-me" data-rank-me="${esc(scope)}"${board ? ` data-board="${esc(board)}"` : ''}><span class="muted">Checking your spot…</span></div>`;

export function rankingsPage(site, all, { rows, games }) {
  const main = `<section class="page-head">
    <h1>Rankings</h1>
    <p class="muted">The best players across the hub. Every score comes from progress the server checked, so it's earned.</p>
  </section>
  <section class="row">
    <div class="card rk-main">
      <div class="card-head"><h2>Hub champions</h2><span class="muted">Points from every game's ranking</span></div>
      ${rows.length ? `${podium(rows, r => points(r.points), 'hub')}
        ${rows.length > 3 ? `<ol class="rk-list" data-board="hub">${rows.slice(3, 50).map(r => rkRow(r, points(r.points), r.games.map(x => `#${x.rank} ${esc(x.title)}`).join(' · '))).join('')}</ol>` : ''}` : noRanks()}
    </div>
    <aside class="card rk-side">
      <h2>Your spot</h2>
      ${meBox('hub')}
      <h3>How points work</h3>
      <p class="muted">Every game has its own ranking. A place in its top 100 earns points: #1 gets 100, #2 gets 99, down to 1 point for #100. Your points from all games add up here.</p>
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
      <h3>How it works</h3>
      <p class="muted">Your best counts, so spending or starting over never drops you. Scores come from progress the server checked. The top 100 are shown.</p>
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
  const main = `<h1 class="sr">${esc(site.title)}: ${esc(site.tagline)}</h1>
  <section class="hero h${top.length}" data-hero>${top.map((g, k) => card(g, k === 0 ? 'big' : '')).join('')}</section>
  ${big ? [pop.length >= 3 ? row('Popular this week', pop.slice(0, 10), '', true) : '', row('New', byNew.slice(0, 12)),
    ...genres.map(([x, l]) => row(x, l.slice(0, 12), `/genre/${slugify(x)}/`))].join('') : ''}
  <section class="shelf${rest.length ? '' : ' only-search'}">
    ${big ? '<div class="shelf-head"><h2>All games</h2></div>' : ''}
    <div class="grid" id="all">${games.map(g => card(g, top.includes(g) ? 'in-top' : '')).join('')}</div>
    <p class="empty-note" data-none hidden>No games match your search.</p>
  </section>`;
  return layout({ site, page: 'home', body: shell({ site, games: all, active: 'home', main }) });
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

// filled in by account.js for the signed-in player (nothing personal is in the HTML)
export function profilePage(site, all = []) {
  const main = `<div class="profile" data-profile><section class="card"><p class="muted">Loading your profile…</p></section></div>`;
  return layout({ site, title: 'Your profile', page: 'profile', body: shell({ site, games: all, active: '', main }) });
}

// ---------- terms of service ----------
export function termsPage(site, all = []) {
  const main = `<section class="card prose">
    <h1>Terms of Service</h1>
    <p class="muted">Last updated 7 December 2026. The short version: the games are free, play fair, be kind, and we can't promise the site is always perfect.</p>
    <h2>Using ${esc(site.title)}</h2>
    <p>${esc(site.title)} is a free collection of browser games${site.author ? ` made by ${esc(site.author)}` : ''}. You can play as a guest or sign in with Google. By using the site you agree to these terms; if you don't, please don't use it.</p>
    <h2>Your account</h2>
    <p>Signing in is optional. You're responsible for what happens with your account, so keep your Google account safe. You can delete your account at any time from <b>Your profile</b>; that erases its progress, as described in the <a href="/privacy/">Privacy</a> page.</p>
    <h2>Playing fair</h2>
    <p>Please don't cheat, edit your saves or scores, use bots or scripts, look for ways around the save rules, or try to break or overload the site. Progress that breaks a game's rules isn't saved, and players who cheat can be hidden from the rankings or have their account removed.</p>
    <h2>Nicknames</h2>
    <p>Your nickname is shown to other players on the rankings. Don't use a name that is offensive, impersonates someone, or contains personal details like an email address or phone number. Names like that can be reset without notice.</p>
    <h2>The games and the site</h2>
    <p>The games, their art, music and code belong to their creator. You may play them here and share links to them, but not copy, resell or republish them elsewhere. Games can be updated, changed or taken down at any time, and rankings or progress may occasionally need to be corrected or reset.</p>
    <h2>No guarantees</h2>
    <p>${esc(site.title)} is provided as it is, for free. We do our best to keep it running and your progress safe, but we can't guarantee the site will always be available or free of errors, and we aren't liable for lost progress or any other loss from using it, as far as the law allows.</p>
    <h2>Changes</h2>
    <p>These terms may change as the site grows. If they change in a meaningful way, the date at the top will change too; continuing to use the site means you accept the new terms.</p>
  </section>`;
  return layout({ site, title: 'Terms of Service', page: 'terms', body: shell({ site, games: all, active: 'terms', main }) });
}

export function privacyPage(site, all = []) {
  const main = `<section class="card prose">
    <h1>Privacy</h1>
    <p class="muted">The short version: we keep your game progress so it can't be lost or tampered with, nothing more, and you can delete it.</p>
    <h2>Playing as a guest</h2>
    <p>Your progress in each game is kept on our server, linked to an anonymous ID in a cookie on this browser: no name, no email. It's removed after 400 days without playing (or after 2 days if you never saved anything). Your favourites and playtime stay in your own browser.</p>
    <h2>Signing in with Google</h2>
    <p>If you choose to sign in, Google tells us your name, email address and profile picture, and an ID for your Google account. We use them only to show who's signed in and to keep your data together. We never post anything or see your Google password.</p>
    <p>Signed in, your game progress belongs to your account, so you can continue on any device; your favourites and playtime are saved to it too. Progress you made as a guest on this browser moves into your account. When the account already had its own progress in a game, we ask which one to continue and keep the other under Earlier saves.</p>
    <h2>Rankings</h2>
    <p>Signed-in players appear on the public rankings with their best scores, under a short name: your first name and initial, or a name you pick on your profile. You can turn this off on your profile at any time. Guests never appear.</p>
    <h2>Counting visits</h2>
    <p>To know which games people play, we count page views and how many visitors come each day. This is anonymous: no cookies are used for it and no IP addresses are kept. A visitor is only recognised within the same day, so nobody can be followed from one day to the next.</p>
    <h2>What we don't do</h2>
    <p>No ads, no tracking across sites, no selling or sharing of your data. There's one cookie: the one that links this browser to its progress (and keeps you signed in).</p>
    <h2>Deleting your data</h2>
    <p>Signed in, open <b>Your profile</b> (from your picture, top right) and choose <b>Delete my account</b>: your account and all its progress are erased. As a guest, clear this site's cookies in your browser: the progress can no longer be reached and is removed automatically later.</p>
    ${site.author ? `<p class="muted">${esc(site.title)} is made by ${esc(site.author)}.</p>` : ''}
  </section>`;
  return layout({ site, title: 'Privacy', page: 'privacy', body: shell({ site, games: all, active: 'privacy', main }) });
}

export function notFoundPage(site, all = []) {
  const main = `<section class="card nf">${skull(72, '#12232b')}<h1>Game over: page not found</h1><p class="muted">It may have moved or been taken down.</p><a class="btn green" href="/">Back to all games</a></section>`;
  return layout({ site, title: 'Not found', page: 'nf', body: shell({ site, games: all, active: '', main }) });
}
