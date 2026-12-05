// Turns the catalog into HTML pages. Used by both the dev server (on the fly)
// and the build (written to dist/), so they always look the same.
// Design: "Clean light" — a white floating navbar, soft white cards on a light
// sage background, Nunito, and the pixel-skull logo.
import { isListed } from './catalog.mjs';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const paras = s => esc(s).split(/\n\s*\n/).map(p => `<p>${p.replace(/\n/g, '<br>')}</p>`).join('');
const fmtDate = d => new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const host = u => { try { return new URL(u).host; } catch { return u; } };
const hue = g => [...g.slug].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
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
};
export const ic = (name, size = 20) => `<svg class="ic" viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;

function cover(g, cls = 'img') {
  if (g.cover) return `<img class="${cls}" src="${url.media(g, g.cover)}" alt="" loading="lazy">`;
  return `<div class="${cls} nocover" style="--h:${hue(g)}"><span>${esc(g.title[0] || '?')}</span></div>`;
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
export function card(g) {
  return `<article class="gcard ${g.status === 'maintenance' ? 'off' : ''}" data-slug="${g.slug}" data-genres="${esc(g.genres.join('|').toLowerCase())}" data-text="${esc([g.title, g.tagline, ...g.genres, ...g.tags].join(' ').toLowerCase())}">
    <a class="gthumb" href="${url.game(g)}" aria-label="${esc(g.title)}">${cover(g)}${statusPill(g)}</a>
    ${favBtn(g)}
    <div class="gbody">
      <div><h3><a href="${url.game(g)}">${esc(g.title)}</a></h3><p>${esc(g.genres.join(' · ')) || '&nbsp;'}</p></div>
      ${canPlay(g) ? `<a class="gplay" href="${esc(url.play(g))}"${target(g)} aria-label="Play ${esc(g.title)}">${ic('play', 14)}</a>` : ''}
    </div>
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
</head>
<body class="page-${page}">
${body}
</body>
</html>
`;
}

function navbar(site, active) {
  const link = (href, label, key) => `<a href="${href}" data-nav="${key}"${active === key ? ' class="on" aria-current="page"' : ''}>${label}</a>`;
  return `<header class="topnav">
  <div class="bar">
    <a class="brand" href="/" aria-label="${esc(site.title)} home">
      <span class="brand-tile">${skull(28)}</span>
      <span class="brand-text"><b>${esc(site.title)}</b><small>${esc(site.tagline)}</small></span>
    </a>
    <nav class="links" aria-label="Main">
      ${link('/', 'Home', 'home')}${link('/all/', 'All games', 'all')}${link('/favourites/', 'Favourites', 'favourites')}${link('/recent/', 'Recently played', 'recent')}
    </nav>
    <span class="grow"></span>
    <form class="search" action="/all/" role="search">
      ${ic('search', 17)}<label class="sr" for="q">Search games</label>
      <input id="q" name="q" type="search" placeholder="Search games" autocomplete="off">
    </form>
    <button class="btn dark surprise" type="button" data-surprise>${ic('dice', 18)}<span>Surprise me</span></button>
  </div>
</header>`;
}

function footer(site, games) {
  const genres = [...new Set(games.flatMap(g => g.genres))].sort();
  return `<footer class="foot">
  <div class="foot-main">
    <div class="foot-brand">
      <div class="foot-logo">${skull(52)}<b>${esc(site.title)}</b></div>
      <p class="foot-line">No coins needed. Every game here is <em>free</em>.</p>
      <p class="foot-note">${site.author ? `Made by ${esc(site.author)}. ` : ''}Your saves, playtime and favourites stay in your own browser.</p>
    </div>
    <nav aria-label="Browse"><span>BROWSE</span><a href="/">Home</a><a href="/all/">All games</a><a href="/favourites/">Favourites</a><a href="/recent/">Recently played</a></nav>
    ${genres.length ? `<nav aria-label="Genres"><span>GENRES</span>${genres.map(x => `<a href="/all/?genre=${encodeURIComponent(x.toLowerCase())}">${esc(x)}</a>`).join('')}</nav>` : ''}
  </div>
  <div class="ground" aria-hidden="true"></div>
  <div class="foot-base"><span>© ${new Date().getFullYear()} ${esc(site.title)}</span><span>Press ${ic('play', 11)} to play</span></div>
</footer>`;
}

function shell({ site, games, active, main }) {
  const listed = games.filter(isListed);
  return `${navbar(site, active)}
<main class="wrap">
${main}
${footer(site, listed)}
</main>
<script type="application/json" id="catalog">${clientData(listed)}</script>`;
}

const soonCard = games => (games.length < 6 ? '<div class="gcard soon"><b>Next game in the works</b><span>New games land here first</span></div>' : '');

// ---------- home ----------
export function homePage(site, all) {
  const games = all.filter(isListed);
  const newest = [...games].sort((a, b) => b.released.localeCompare(a.released))[0];
  const featured = games.find(g => g.featured) || newest;

  const feature = featured ? `<section class="row">
    <article class="card feature">
      <div class="card-head"><h2>Featured game</h2><span class="muted">Released ${fmtDate(featured.released + 'T00:00:00Z')}</span></div>
      <div class="feature-body">
        <a class="feature-art" href="${url.game(featured)}" aria-label="${esc(featured.title)}">${cover(featured)}</a>
        <div class="feature-text">
          <h3>${esc(featured.title)}</h3>
          <p>${esc(featured.tagline)}</p>
          <div class="pills">${pills([...featured.genres, ...featured.tags.slice(0, 1)])}</div>
          <div class="actions">${playBtn(featured)}<a class="btn soft" href="${url.game(featured)}">Details</a>${favBtn(featured, 'fav square')}</div>
        </div>
      </div>
    </article>
    <aside class="card landed">
      <h2>${newest && isNew(newest) ? 'Just landed:<br>a new game!' : 'Fresh on<br>the shelf'}</h2>
      <div class="stickers">
        <span class="sticker blob">Free<small>to play</small></span>
        ${newest?.tags[0] ? `<span class="sticker round">${esc(newest.tags[0])}<small>${esc((newest.genres[0] || '').toLowerCase())}</small></span>` : ''}
        <a class="landed-art" href="${newest ? url.game(newest) : '/'}" aria-label="${esc(newest?.title || '')}">${newest ? cover(newest) : ''}</a>
      </div>
    </aside>
  </section>` : `<section class="card empty"><h2>No games yet</h2><p class="muted">Add one in the admin.</p></section>`;

  const latest = [...games].sort((a, b) => b.released.localeCompare(a.released)).slice(0, 6);
  const main = `<h1 class="sr">${esc(site.title)}: ${esc(site.tagline)}</h1>
  ${feature}
  <section class="shelf">
    <div class="shelf-head"><h2>Latest games</h2><a class="see-all" href="/all/">See all ${games.length} ${games.length === 1 ? 'game' : 'games'} ${ic('chevron', 16)}</a></div>
    <div class="grid">${latest.map(card).join('')}${soonCard(games)}</div>
  </section>`;
  return layout({ site, page: 'home', body: shell({ site, games: all, active: 'home', main }) });
}

// ---------- all games ----------
export function allPage(site, all) {
  const games = all.filter(isListed).sort((a, b) => b.released.localeCompare(a.released));
  const genres = [...new Set(games.flatMap(g => g.genres))].sort();
  const main = `<section class="page-head">
    <h1>All games <span class="count">${games.length}</span></h1>
    <p class="muted">Every game on the shelf, newest first. All free, all in your browser.</p>
  </section>
  <section class="shelf">
    ${genres.length > 1 ? `<div class="chips" role="group" aria-label="Filter by genre"><button class="chip on" type="button" data-genre="">All</button>${genres.map(x => `<button class="chip" type="button" data-genre="${esc(x.toLowerCase())}">${esc(x)} · ${games.filter(g => g.genres.includes(x)).length}</button>`).join('')}</div>` : ''}
    <div class="grid" id="all">${games.map(card).join('')}${soonCard(games)}</div>
    <p class="empty-note" data-none hidden>No games match your search.</p>
  </section>`;
  return layout({ site, title: 'All games', page: 'all', body: shell({ site, games: all, active: 'all', main }) });
}

// ---------- favourites / recently played (filled in by the browser) ----------
export function listPage(site, all, kind) {
  const fav = kind === 'favourites';
  const main = `<section class="page-head">
    <h1>${fav ? 'Favourites' : 'Recently played'}</h1>
    <p class="muted">${fav ? 'Games you marked with a heart.' : 'Games you played on this device, most recent first.'} Saved in this browser only.</p>
  </section>
  <section class="shelf">
    <div class="grid" data-list="${kind}"></div>
    <div class="card empty-card" data-list-empty hidden>
      ${skull(56, '#12232b')}
      <h2>${fav ? 'No favourites yet' : 'Nothing played yet'}</h2>
      <p class="muted">${fav ? `Tap the ${ic('heart', 15)} on any game to keep it here.` : 'Games you play show up here so you can jump back in.'}</p>
      <a class="btn green" href="/all/">Browse all games</a>
    </div>
  </section>`;
  return layout({ site, title: fav ? 'Favourites' : 'Recently played', page: kind, body: shell({ site, games: all, active: kind, main }) });
}

// ---------- game page ----------
export function gamePage(site, all, g) {
  const listed = all.filter(isListed);
  const more = listed.filter(x => x.slug !== g.slug)
    .map(x => ({ x, s: x.genres.filter(k => g.genres.includes(k)).length + x.tags.filter(k => g.tags.includes(k)).length * 0.5 }))
    .sort((a, b) => b.s - a.s).slice(0, 3).map(o => o.x);
  const main = `
  <nav class="crumbs" aria-label="Breadcrumb"><a href="/">Home</a>${ic('chevron', 14)}<a href="/all/">All games</a>${ic('chevron', 14)}<span aria-current="page">${esc(g.title)}</span></nav>
  <section class="card ghero">
    <div class="ghero-art">${cover(g)}</div>
    <div class="ghero-text">
      <div class="pills">${isNew(g) && g.status === 'published' ? '<span class="pill teal">New</span>' : ''}${statusPill(g)}${pills(g.genres)}</div>
      <h1>${esc(g.title)}</h1>
      <p class="lead">${esc(g.tagline)}</p>
      <div class="actions">${playBtn(g, 'btn green big', 'Play now')}${favBtn(g, 'fav square big')}</div>
      ${g.status === 'maintenance' ? '<p class="notice">This game is being updated. Check back soon!</p>' : ''}
      <dl>
        <dt>Released</dt><dd>${fmtDate(g.released + 'T00:00:00Z')}</dd>
        ${g.builtAt ? `<dt>Updated</dt><dd>${fmtDate(g.builtAt)}</dd>` : ''}
        <dt>Plays in</dt><dd>${g.external ? esc(host(g.external)) : 'Your browser, no download'}</dd>
      </dl>
    </div>
  </section>
  <section class="row">
    <div class="card myplay" data-mine="${g.slug}">
      <div class="card-head"><h2>Your play</h2><span class="muted">Saved in this browser only</span></div>
      <div class="stats">
        <div><span class="label">Playtime</span><b data-m="time">0m</b><span class="tag green">on this device</span></div>
        <div><span class="label">Sessions</span><b data-m="sessions">0</b><span class="tag teal" data-m="since">not played yet</span></div>
        <div><span class="label">Last played</span><b data-m="last">Never</b><span class="tag dark" data-m="lastday">—</span></div>
      </div>
    </div>
    <aside class="card howto">
      <h2>How to play</h2>
      ${g.controls ? paras(g.controls) : '<p>Press Play and follow the in-game tips.</p>'}
    </aside>
  </section>
  ${g.description ? `<section class="card about"><h2>About the game</h2>${paras(g.description)}${g.tags.length ? `<div class="pills">${pills(g.tags)}</div>` : ''}</section>` : ''}
  ${g.screenshots.length ? `<section class="shelf"><div class="shelf-head"><h2>Screenshots</h2><span class="muted">Click to enlarge</span></div>
    <div class="shots" data-gallery>${g.screenshots.map((s, i) => `<a href="${url.media(g, s)}" data-shot="${i}" aria-label="Open screenshot ${i + 1}"><img src="${url.media(g, s)}" alt="${esc(g.title)} screenshot ${i + 1}" loading="lazy"></a>`).join('')}</div></section>` : ''}
  ${more.length ? `<section class="shelf"><div class="shelf-head"><h2>More like this</h2></div><div class="grid">${more.map(card).join('')}</div></section>` : ''}`;
  return layout({ site, title: g.title, desc: g.tagline, page: 'game', image: g.cover ? url.media(g, g.cover) : '', body: shell({ site, games: all, active: 'all', main }) });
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
    <a class="btn small light" href="/">More games</a>
  </div>
  ${ok ? `<iframe id="game" src="${url.files(g)}" title="${esc(g.title)}" allow="autoplay; fullscreen; gamepad" allowfullscreen></iframe>`
    : `<div class="play-off"><div>${cover(g)}<h1>${esc(g.title)}</h1><p>${g.status === 'maintenance' ? 'This game is being updated. Back soon!' : 'This game isn’t available yet.'}</p><a class="btn green" href="/">See other games</a></div></div>`}
  <script>window.__GAME__ = ${json({ slug: g.slug, title: g.title })};</script>`;
  return layout({ site, title: `Play ${g.title}`, desc: g.tagline, body, page: 'play' });
}

export function notFoundPage(site, all = []) {
  const main = `<section class="card nf">${skull(72, '#12232b')}<h1>Game over: page not found</h1><p class="muted">It may have moved or been taken down.</p><a class="btn green" href="/">Back to all games</a></section>`;
  return layout({ site, title: 'Not found', page: 'nf', body: shell({ site, games: all, active: '', main }) });
}
