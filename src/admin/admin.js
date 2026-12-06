// The local admin: list games, add / edit / disable / delete, upload media and
// game files. Talks to the dev server's /api (only reachable from this computer).
const $ = (s, el = document) => el.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const STATUS = { published: 'Published', maintenance: 'Back soon', hidden: 'Hidden', draft: 'Draft' };
const slugify = s => s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
const media = (g, f) => `/media/${g.slug}/${encodeURIComponent(f)}?v=${g.version}`;
const when = iso => new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });

async function api(method, path, data, headers = {}) {
  const isFile = data instanceof Blob;
  const r = await fetch('/api' + path, {
    method,
    headers: { 'x-hub-admin': '1', ...(data && !isFile ? { 'content-type': 'application/json' } : {}), ...headers },
    body: data ? (isFile ? data : JSON.stringify(data)) : undefined,
  });
  const out = await r.json().catch(() => ({}));
  // logged out (session expired or the dev server restarted): back to the login
  if (r.status === 401 && !path.startsWith('/auth')) { showGate(false); throw new Error('Please log in again.'); }
  if (!r.ok) throw Object.assign(new Error(out.error || r.statusText), { log: out.log });
  return out;
}

// ---------- login ----------
function showGate(setup, minLength = 8) {
  document.body.classList.add('locked');
  $('#app').hidden = true;
  document.querySelectorAll('dialog[open]').forEach(d => d.close());
  const g = $('#gate');
  g.hidden = false;
  g.innerHTML = `<form class="card gate-card" id="gate-form" autocomplete="on">
    <span class="gate-ico">${$('.brand-tile').innerHTML}</span>
    <h2>${setup ? 'Create an admin password' : 'Admin login'}</h2>
    <p class="muted">${setup ? `First time here: choose a password for the admin (at least ${minLength} characters). It's stored only on this computer, hashed.` : 'Enter the admin password.'}</p>
    <input type="text" name="username" value="admin" autocomplete="username" hidden>
    <label class="f">Password<input type="password" name="password" required minlength="${setup ? minLength : 1}" autocomplete="${setup ? 'new-password' : 'current-password'}" autofocus></label>
    ${setup ? '<label class="f">Repeat it<input type="password" name="again" required autocomplete="new-password"></label>' : ''}
    <p class="gate-err" role="alert"></p>
    <button class="btn green" type="submit">${setup ? 'Set password and open admin' : 'Log in'}</button>
    <p class="note">${setup ? 'Forgot it later? Delete <code>.local/admin.json</code> and set a new one.' : 'Forgot it? Delete <code>.local/admin.json</code> in the project and set a new one.'}</p>
  </form>`;
  const f = $('#gate-form'), err = $('.gate-err', f);
  $('[name=password]', f).focus();
  f.addEventListener('submit', async e => {
    e.preventDefault();
    const pw = f.elements.password.value;
    if (setup && pw !== f.elements.again.value) { err.textContent = "The two passwords don't match."; return; }
    err.textContent = '';
    try {
      await busy(f, () => api('POST', setup ? '/auth/setup' : '/auth/login', { password: pw }));
      openApp();
    } catch (x) { err.textContent = x.message; f.elements.password.select(); }
  });
}
function openApp() {
  document.body.classList.remove('locked');
  $('#gate').hidden = true; $('#gate').innerHTML = '';
  $('#app').hidden = false;
  refresh().catch(e => toast(e.message, true));
}
async function start() {
  const a = await api('GET', '/auth');
  if (a.loggedIn) openApp(); else showGate(a.setup, a.minLength);
}
const upload = (method, path, file) => api(method, path, file, { 'content-type': file.type || 'application/octet-stream', 'x-filename': file.name });

const ICONS = {
  star: '<path d="m12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z" fill="currentColor"/>',
  play: '<path d="M8 5.5v13l10.5-6.5z" fill="currentColor" stroke="none"/>',
  open: '<path d="M14 4h6v6M20 4l-8.5 8.5M18 14v4.5A1.5 1.5 0 0 1 16.5 20h-11A1.5 1.5 0 0 1 4 18.5v-11A1.5 1.5 0 0 1 5.5 6H10"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13.5 6.5 4 4"/>',
  trash: '<path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 12.5h9l1-12.5"/>',
};
const ic = (n, size = 17) => `<svg class="ic" viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[n]}</svg>`;

// a styled yes/no question instead of the browser's confirm()
// `typed`: the yes button stays locked until this exact text is typed
function ask(title, text, ok = 'OK', note = '', tone = 'danger', typed = '') {
  const d = $('#ask');
  d.innerHTML = `<form method="dialog">
    <div class="dlg-head"><h2>${esc(title)}</h2></div>
    <div class="dlg-body"><p>${text}</p>${note ? `<p>${note}</p>` : ''}
      ${typed ? `<label class="f typed">Type <b>${esc(typed)}</b> to confirm<input name="typed" autocomplete="off" spellcheck="false"></label>` : ''}</div>
    <div class="dlg-foot"><button class="btn soft" value="no">Cancel</button><button class="btn ${tone}" value="yes" ${typed ? 'disabled' : ''}>${esc(ok)}</button></div>
  </form>`;
  d.returnValue = '';
  d.showModal();
  const yes = $('[value=yes]', d), inp = $('[name=typed]', d);
  if (inp) {
    inp.addEventListener('input', () => { yes.disabled = inp.value.trim() !== typed; });
    // Enter only confirms once the text matches
    inp.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); if (!yes.disabled) d.close('yes'); } });
    inp.focus();
  } else $('[value=no]', d).focus();
  return new Promise(res => { d.onclose = () => res(d.returnValue === 'yes' && (!inp || inp.value.trim() === typed)); });
}

function toast(msg, err = false) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'show' + (err ? ' err' : '');
  clearTimeout(t._t);
  t._t = setTimeout(() => { t.className = ''; }, err ? 5000 : 2200);
}
async function busy(el, fn) {
  el?.classList.add('busy');
  try { return await fn(); } catch (e) { toast(e.message, true); throw e; } finally { el?.classList.remove('busy'); }
}

// ---------- list ----------
let games = [];
async function refresh() {
  games = await api('GET', '/games');
  const site = await api('GET', '/site');
  $('#site-title').textContent = site.title;
  document.title = `Admin · ${site.title}`;
  renderList();
}

function warnings(g) {
  const w = [];
  if (!g.cover) w.push('no cover image');
  if (!g.playable) w.push('no game files or link yet');
  if (!g.tagline) w.push('no tagline');
  return w;
}

let filter = 'all';
function renderList() {
  const el = $('#list');
  const count = k => games.filter(g => g.status === k).length;
  $('#summary').textContent = games.length
    ? `${games.length} game${games.length === 1 ? '' : 's'} · ${count('published')} on the site`
    : 'Nothing here yet';
  const chips = [['all', 'All', games.length], ...Object.entries(STATUS).map(([k, v]) => [k, v, count(k)])].filter(([k, , n]) => k === 'all' || n);
  if (!chips.some(([k]) => k === filter)) filter = 'all';
  $('#filters').innerHTML = games.length ? chips.map(([k, v, n]) => `<button type="button" class="chip ${k === filter ? 'on' : ''}" data-filter="${k}">${v}<b>${n}</b></button>`).join('') : '';
  if (!games.length) {
    el.innerHTML = `<div class="aempty"><h3>No games yet</h3><p>Add your first game: its details, a cover, then the game files.</p><button class="btn green" type="button" data-act="add">＋ Add your first game</button></div>`;
    return;
  }
  const shown = games.filter(g => filter === 'all' || g.status === filter);
  el.innerHTML = shown.map(g => {
    const w = warnings(g);
    const build = g.external ? 'External link' : g.hasBuild ? `Game files from ${when(g.builtAt)}` : 'No game files';
    return `<div class="arow ${g.status === 'published' ? '' : 'off'}" data-slug="${g.slug}">
      ${g.cover ? `<img class="cv" src="${media(g, g.cover)}" alt="">` : `<div class="cv" style="background:hsl(${[...g.slug].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7)} 45% 50%)">${esc(g.title[0])}</div>`}
      <div>
        <h3>${esc(g.title)} <span class="pill ${g.status}">${STATUS[g.status]}</span></h3>
        <div class="meta">/${g.slug} · ${esc(g.genres.join(', ') || 'No genre')} · ${build}</div>
        ${w.length ? `<div class="warns">${w.map(x => `<span class="warn">${x}</span>`).join('')}</div>` : ''}
      </div>
      <div class="ctl">
        <button class="feat ${g.featured ? 'on' : ''}" type="button" data-act="feature" title="${g.featured ? 'The featured game (click to stop featuring it)' : 'Make this the featured game'}" aria-pressed="${!!g.featured}">${ic('star', 18)}</button>
        <select class="status-sel" data-act="status" aria-label="Status of ${esc(g.title)}">${Object.entries(STATUS).map(([k, v]) => `<option value="${k}" ${k === g.status ? 'selected' : ''}>${v}</option>`).join('')}</select>
        ${g.playable ? `<a class="btn small" href="${g.external ? esc(g.external) : `/play/${g.slug}/`}" target="_blank">${ic('play', 14)}Play</a>` : ''}
        <a class="btn small" href="/game/${g.slug}/" target="_blank">${ic('open', 15)}Page</a>
        <button class="btn small dark" type="button" data-act="edit">${ic('edit', 15)}Edit</button>
        <button class="btn small danger icon" type="button" data-act="delete" title="Delete" aria-label="Delete ${esc(g.title)}">${ic('trash', 17)}</button>
      </div>
    </div>`;
  }).join('') || `<p class="note">No ${STATUS[filter].toLowerCase()} games.</p>`;
}

document.addEventListener('click', async e => {
  const fb = e.target.closest('[data-filter]');
  if (fb) { filter = fb.dataset.filter; return renderList(); }
  const b = e.target.closest('[data-act]');
  if (!b || b.tagName === 'SELECT') return;
  if (b.tagName === 'A') e.preventDefault();
  const row = b.closest('.arow'), slug = row?.dataset.slug, g = games.find(x => x.slug === slug);
  const act = b.dataset.act;
  if (act === 'logout') { await api('POST', '/auth/logout'); games = []; $('#list').innerHTML = ''; return showGate(false); }
  if (act === 'add') return openEditor(null);
  if (act === 'site') return openSite();
  if (act === 'edit') return openEditor(slug);
  if (act === 'feature') {
    const ok = await confirmFeature(g, !g.featured);
    if (!ok) return;
    await busy(row, () => api('PUT', `/games/${slug}`, { featured: !g.featured }));
    toast(g.featured ? `${g.title} is no longer featured` : `${g.title} is now the featured game`);
    return refresh();
  }
  if (act === 'delete') {
    if (!await ask(`Delete ${g.title}?`, 'It disappears from the site after you publish. The folder moves to <code>.trash/</code> in this project, so you can still get it back.', 'Delete game', 'To take it down for a while instead, set its status to <b>Hidden</b>.', 'danger', g.slug)) return;
    await busy(row, () => api('DELETE', `/games/${slug}`));
    toast(`Deleted ${g.title} (moved to .trash/)`);
    return refresh();
  }
});
document.addEventListener('change', async e => {
  const s = e.target.closest('select[data-act=status]');
  if (!s) return;
  const row = s.closest('.arow');
  await busy(row, () => api('PUT', `/games/${row.dataset.slug}`, { status: s.value }));
  toast(`Status: ${STATUS[s.value]}`);
  refresh();
});

// one featured game at a time: say what changes before it does
function confirmFeature(g, on) {
  const now = games.find(x => x.featured && x.slug !== g.slug);
  if (on) return ask(`Feature ${g.title}?`,
    now ? `It takes the <b>Featured game</b> spot at the top of the home page, replacing <b>${esc(now.title)}</b>.` : 'It shows as the <b>Featured game</b> at the top of the home page.',
    'Feature it', g.status !== 'published' ? `It's <b>${STATUS[g.status]}</b> right now, so it only shows once it's published.` : '', 'green');
  return ask(`Stop featuring ${g.title}?`, 'With no featured game, the home page shows the newest game in that spot.', 'Stop featuring', '', 'dark');
}

// ---------- site settings ----------
async function openSite() {
  const d = $('#site'), s = await api('GET', '/site');
  d.innerHTML = `<form method="dialog">
    <div class="dlg-head"><h2>Site settings</h2><button class="x" value="cancel" aria-label="Close">✕</button></div>
    <div class="dlg-body"><div class="sec grid2">
      <label class="f full">Site name<input name="title" value="${esc(s.title)}" required></label>
      <label class="f full">Tagline<input name="tagline" value="${esc(s.tagline)}"></label>
      <label class="f full">Made by <small>(shown in the footer; optional)</small><input name="author" value="${esc(s.author)}"></label>
    </div>
    <div class="sec grid2">
      <label class="f full">New admin password <small>(leave empty to keep the current one)</small><input type="password" name="newpw" autocomplete="new-password"></label>
    </div></div>
    <div class="dlg-foot"><button class="btn soft" value="cancel">Cancel</button><button class="btn green" value="save">Save</button></div>
  </form>`;
  d.showModal();
  d.onclose = async () => {
    if (d.returnValue !== 'save') return;
    const f = Object.fromEntries(new FormData($('form', d)));
    const pw = f.newpw; delete f.newpw;
    await busy(null, () => api('PUT', '/site', f));
    if (pw) {
      try { await api('POST', '/auth/setup', { password: pw }); toast('Saved · password changed'); }
      catch (e) { toast(`Saved, but the password wasn't changed: ${e.message}`, true); }
    } else toast('Saved');
    refresh();
  };
}

// ---------- editor ----------
let current = null; // game being edited (null while adding)
let tab = 'zip';

function openEditor(slug) {
  current = slug ? games.find(g => g.slug === slug) : null;
  tab = current?.external ? 'link' : current?.source ? 'project' : 'zip';
  renderEditor();
  $('#editor').showModal();
}

function renderEditor() {
  const g = current, d = $('#editor');
  const v = k => esc(g ? (Array.isArray(g[k]) ? g[k].join(', ') : g[k]) : '');
  const allGenres = [...new Set(games.flatMap(x => x.genres))];
  d.innerHTML = `<form id="form" autocomplete="off">
    <div class="dlg-head"><h2>${g ? `Edit · ${esc(g.title)}` : 'Add a game'}</h2><button class="x" type="button" data-close aria-label="Close">✕</button></div>
    <div class="dlg-body">
      <section class="sec"><h3>Details</h3><div class="grid2">
        <label class="f">Title<input name="title" value="${v('title')}" required maxlength="80"></label>
        <label class="f">Web address <small>${g ? '(fixed once created, so links keep working)' : '(letters, numbers and dashes)'}</small>
          <input name="slug" value="${v('slug')}" ${g ? 'disabled' : ''} pattern="[a-z0-9]+(-[a-z0-9]+)*" placeholder="my-game"></label>
        <label class="f full">Tagline <small>(one line on the cards)</small><input name="tagline" value="${v('tagline')}" maxlength="160"></label>
        <label class="f full">Description <small>(blank line = new paragraph)</small><textarea name="description" rows="5">${v('description')}</textarea></label>
        <label class="f">Genres <small>(comma separated; the home page filters by these)</small><input name="genres" value="${v('genres')}" list="genre-list" placeholder="Simulation, Casual"></label>
        <label class="f">Tags <small>(extra keywords)</small><input name="tags" value="${v('tags')}" placeholder="3D, cozy, coffee"></label>
        <label class="f full">Controls <small>(optional)</small><textarea name="controls" rows="2">${v('controls')}</textarea></label>
        <label class="f">Release date<input type="date" name="released" value="${g ? g.released : new Date().toISOString().slice(0, 10)}"></label>
        <label class="f">Status<select name="status">${Object.entries(STATUS).map(([k, s]) => `<option value="${k}" ${(g ? g.status : 'draft') === k ? 'selected' : ''}>${s}</option>`).join('')}</select></label>
        <label class="f">Order <small>(lower comes first)</small><input type="number" name="order" value="${g ? g.order : 100}"></label>
        <label class="check"><input type="checkbox" name="featured" ${g?.featured ? 'checked' : ''}> Featured on the home page <small class="note">(one game at a time)</small></label>
      </div></section>
      <datalist id="genre-list">${allGenres.map(x => `<option value="${esc(x)}">`).join('')}</datalist>
      ${g ? mediaSection(g) + filesSection(g) : '<p class="note">After you create the game you can add its cover, screenshots and game files.</p>'}
    </div>
    <div class="dlg-foot">
      ${g ? `<a class="btn soft left" href="/game/${g.slug}/" target="_blank">Preview page ↗</a>` : ''}
      <button class="btn soft" type="button" data-close>${g ? 'Close' : 'Cancel'}</button>
      <button class="btn green" type="submit">${g ? 'Save details' : 'Create game'}</button>
    </div>
  </form>`;
  const form = $('#form', d);
  if (!g) {
    const t = form.elements.title, s = form.elements.slug;
    t.addEventListener('input', () => { if (!s.dataset.touched) s.value = slugify(t.value); });
    s.addEventListener('input', () => { s.dataset.touched = 1; });
  }
  form.addEventListener('submit', saveDetails);
}

function mediaSection(g) {
  return `<section class="sec"><h3>Images</h3>
    <div class="cover-box">
      ${g.cover ? `<img src="${media(g, g.cover)}" alt="Cover">` : '<div class="ph">No cover yet</div>'}
      <div>
        <b>Cover</b><p class="note">Shown on cards and at the top of the game page. 16:9, about 1280×720.</p>
        <label class="btn small dark">${g.cover ? 'Replace cover' : 'Upload cover'}<input type="file" accept="image/*" data-up="cover" hidden></label>
      </div>
    </div>
    <p class="sub-h"><b>Screenshots</b> <span class="note">optional, shown on the game page</span></p>
    <div class="ashots">${g.screenshots.map((s, i) => `<div class="shot"><img src="${media(g, s)}" alt=""><div class="tools">
      ${i ? `<button type="button" data-shot="${s}" data-dir="-1" title="Move left">←</button>` : ''}
      ${i < g.screenshots.length - 1 ? `<button type="button" data-shot="${s}" data-dir="1" title="Move right">→</button>` : ''}
      <button type="button" data-shot="${s}" data-del title="Remove">✕</button></div></div>`).join('')}</div>
    <label class="btn small dark">＋ Add screenshots<input type="file" accept="image/*" multiple data-up="shots" hidden></label>
  </section>`;
}

function filesSection(g) {
  const src = g.source || {};
  const state = g.external ? `<div class="state ok">🔗 Opens <b>${esc(g.external)}</b></div>`
    : g.hasBuild ? `<div class="state ok"><span>✅ Game files installed · ${when(g.builtAt)}</span><span><a class="btn small" href="/play/${g.slug}/" target="_blank">Play ↗</a> <button class="btn small danger" type="button" data-rmbuild>Remove files</button></span></div>`
    : '<div class="state no">No game files yet: players will see "Coming soon".</div>';
  return `<section class="sec"><h3>Game files</h3>
    ${state}
    <div class="tabs">
      <button type="button" data-tab="zip" class="${tab === 'zip' ? 'on' : ''}">Upload a .zip</button>
      <button type="button" data-tab="project" class="${tab === 'project' ? 'on' : ''}">From a project folder</button>
      <button type="button" data-tab="link" class="${tab === 'link' ? 'on' : ''}">External link</button>
    </div>
    ${tab === 'zip' ? `<p class="note">Zip the <b>built</b> game (the folder with <code>index.html</code>, e.g. Vite's <code>dist/</code>). It's served at <code>/games/${g.slug}/</code>, so it must use relative paths (Vite: <code>base: './'</code>).</p>
      <label class="btn small dark" style="margin-top:10px">Choose .zip…<input type="file" accept=".zip,application/zip" data-up="zip" hidden></label>` : ''}
    ${tab === 'project' ? `<p class="note">Best for your own games: builds the project on this computer and copies the output in. Use it again (or <code>npm run sync</code>) after you change the game. The folder path is stored only on this computer.</p>
      <div class="grid2" style="margin-top:10px">
        <label class="f full">Project folder<input name="project" value="${esc(src.project || '')}" placeholder="~/Code/my-game"></label>
        <label class="f">Build command<input name="command" value="${esc(src.command || 'npm run build')}"></label>
        <label class="f">Output folder<input name="output" value="${esc(src.output || 'dist')}"></label>
      </div>
      <p style="margin-top:12px"><button class="btn small green" type="button" data-build>Build &amp; import</button> <span class="note" id="build-msg"></span></p>
      <div id="build-log"></div>` : ''}
    ${tab === 'link' ? `<p class="note">For games hosted somewhere else (itch.io, an app store, another site). The Play button opens this link.</p>
      <div class="grid2" style="margin-top:10px"><label class="f full">Game URL<input name="external" value="${esc(g.external)}" placeholder="https://…"></label></div>
      <p style="margin-top:12px"><button class="btn small green" type="button" data-savelink>Save link</button>${g.external ? ' <button class="btn small" type="button" data-clearlink>Stop using a link</button>' : ''}</p>` : ''}
  </section>`;
}

async function saveDetails(e) {
  e.preventDefault();
  const f = e.target, v = n => f.elements[n].value;
  const data = {
    title: v('title'), tagline: v('tagline'), description: v('description'), genres: v('genres'), tags: v('tags'),
    controls: v('controls'), released: v('released'), status: v('status'), order: v('order'), featured: f.elements.featured.checked,
  };
  // ticking "Featured" moves the feature here: ask first
  if (data.featured !== !!current?.featured && !(await confirmFeature(current || { title: v('title') || 'this game', slug: '', status: data.status }, data.featured))) {
    data.featured = !!current?.featured;
    f.elements.featured.checked = data.featured;
  }
  if (current) {
    current = await busy(f, () => api('PUT', `/games/${current.slug}`, data));
    toast('Saved');
  } else {
    current = await busy(f, () => api('POST', '/games', { ...data, slug: v('slug') || slugify(v('title')) }));
    toast('Created. Now add a cover and the game files.');
  }
  await refresh();
  renderEditor();
}

// editor clicks + uploads
$('#editor').addEventListener('click', async e => {
  const t = e.target;
  if (t.closest('[data-close]')) return $('#editor').close();
  const g = current;
  if (!g) return;
  const fs = t.closest('.sec');
  const done = async (next, msg) => { current = next; if (msg) toast(msg); await refresh(); renderEditor(); };
  if (t.dataset.tab) { tab = t.dataset.tab; return renderEditor(); }
  if (t.dataset.shot) {
    const name = t.dataset.shot;
    if ('del' in t.dataset) return done(await busy(fs, () => api('DELETE', `/games/${g.slug}/screenshots/${name}`)), 'Screenshot removed');
    return done(await busy(fs, () => api('PATCH', `/games/${g.slug}/screenshots/${name}`, { dir: +t.dataset.dir })));
  }
  if ('rmbuild' in t.dataset) {
    if (!await ask('Remove the game files?', 'The game shows “Coming soon” until you add new ones.', 'Remove files')) return;
    return done(await busy(fs, () => api('DELETE', `/games/${g.slug}/build`)), 'Game files removed');
  }
  if ('savelink' in t.dataset || 'clearlink' in t.dataset) {
    const link = 'clearlink' in t.dataset ? '' : $('[name=external]').value.trim();
    if ('savelink' in t.dataset && !/^https?:\/\//i.test(link)) return toast('Enter a full link starting with https://', true);
    return done(await busy(fs, () => api('PUT', `/games/${g.slug}`, { external: link })), link ? 'Link saved' : 'Link removed');
  }
  if ('build' in t.dataset) {
    const src = { project: $('[name=project]').value.trim(), command: $('[name=command]').value, output: $('[name=output]').value };
    if (!src.project) return toast('Enter the project folder', true);
    $('#build-msg').textContent = 'Building… (this can take a minute)';
    $('#build-log').innerHTML = '';
    try {
      await busy(fs, () => api('PUT', `/games/${g.slug}/source`, src));
      const r = await busy(fs, () => api('POST', `/games/${g.slug}/source`));
      if (g.external) await api('PUT', `/games/${g.slug}`, { external: '' });
      await done(await api('GET', `/games/${g.slug}`), 'Built and imported ✓');
    } catch (err) {
      $('#build-msg').textContent = 'Build failed';
      $('#build-log').innerHTML = `<pre class="log">${esc(err.message)}</pre>`;
    }
  }
});

$('#editor').addEventListener('change', async e => {
  const inp = e.target.closest('input[type=file][data-up]');
  if (!inp || !current || !inp.files.length) return;
  const g = current, fs = inp.closest('.sec'), kind = inp.dataset.up;
  let next;
  if (kind === 'cover') next = await busy(fs, () => upload('PUT', `/games/${g.slug}/cover`, inp.files[0]));
  if (kind === 'shots') for (const f of inp.files) next = await busy(fs, () => upload('POST', `/games/${g.slug}/screenshots`, f));
  if (kind === 'zip') {
    toast('Uploading…');
    next = await busy(fs, () => upload('PUT', `/games/${g.slug}/build`, inp.files[0]));
    if (g.external) next = await api('PUT', `/games/${g.slug}`, { external: '' });
  }
  current = next;
  toast(kind === 'zip' ? 'Game files installed ✓' : 'Uploaded');
  await refresh();
  renderEditor();
});

start().catch(e => toast(e.message, true));
