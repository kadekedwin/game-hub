// The Game Hub admin: list games, add / edit / disable / delete, images, and
// game builds (upload → preview → publish, or roll back to an older build).
// Talks to the Worker's /api. Game files are unpacked here in the browser and
// uploaded one by one, so even big builds stay under the per-request limits.
import { readZip, topLevel, engineOf, isJunk } from './unzip.js';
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
    <p class="muted">${setup ? `First time here: choose a password for the admin (at least ${minLength} characters). Only a salted hash of it is stored.` : 'Enter the admin password.'}</p>
    <input type="text" name="username" value="admin" autocomplete="username" hidden>
    <label class="f">Password<input type="password" name="password" required minlength="${setup ? minLength : 1}" autocomplete="${setup ? 'new-password' : 'current-password'}" autofocus></label>
    ${setup ? '<label class="f">Repeat it<input type="password" name="again" required autocomplete="new-password"></label>' : ''}
    <p class="gate-err" role="alert"></p>
    <button class="btn green" type="submit">${setup ? 'Set password and open admin' : 'Log in'}</button>
    <p class="note">Forgot it? Run <code>npm run admin:reset</code> in the project, then set a new one here.</p>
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
function ask(title, text, ok = 'OK', note = '', tone = 'danger', typed = '', no = 'Cancel') {
  const d = $('#ask');
  d.innerHTML = `<form method="dialog">
    <div class="dlg-head"><h2>${esc(title)}</h2></div>
    <div class="dlg-body"><p>${text}</p>${note ? `<p>${note}</p>` : ''}
      ${typed ? `<label class="f typed">Type <b>${esc(typed)}</b> to confirm<input name="typed" autocomplete="off" spellcheck="false"></label>` : ''}</div>
    <div class="dlg-foot"><button class="btn soft" value="no">${esc(no)}</button><button class="btn ${tone}" value="yes" ${typed ? 'disabled' : ''}>${esc(ok)}</button></div>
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
    const build = g.external ? 'External link' : g.hasBuild ? `Build ${g.build} · ${when(g.builtAt)}` : 'No game files';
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
  if (act === 'logout') {
    if (!await ask('Log out?', "You'll need your password to get back into the admin.", 'Log out', '', 'dark')) return;
    await api('POST', '/auth/logout'); games = []; $('#list').innerHTML = ''; return showGate(false);
  }
  if (act === 'help') return $('#help').showModal();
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
    if (!await ask(`Delete ${g.title}?`, 'It disappears from the site right away. Its builds and images stay in storage.', 'Delete game', 'To take it down for a while instead, set its status to <b>Hidden</b>.', 'danger', g.slug)) return;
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
let builds = [];     // its builds, newest first
let tab = 'upload'; // 'upload' or 'link'
let progress = null; // { done, total, label } while uploading
let working = false;  // an upload is running: the popup can't be closed
// while adding a game: what's been typed and picked, sent when you press Create
let staged = null;
const freshStage = () => ({ fields: {}, cover: null, shots: [], build: null, buildError: '', link: '' });

async function loadBuilds() { builds = current ? await api('GET', `/games/${current.slug}/builds`) : []; }

async function openEditor(slug) {
  current = slug ? games.find(g => g.slug === slug) : null;
  tab = current?.external ? 'link' : 'upload';
  progress = null;
  if (staged) [staged.cover, ...staged.shots].forEach(x => x && URL.revokeObjectURL(x.url));
  staged = current ? null : freshStage();
  await loadBuilds();
  renderEditor();
  $('#editor').showModal();
}

function renderEditor() {
  const g = current, d = $('#editor');
  const val = k => (g ? g[k] : staged.fields[k]);
  const v = k => { const x = val(k); return esc(Array.isArray(x) ? x.join(', ') : x ?? ''); };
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
        <label class="f">Release date<input type="date" name="released" value="${val('released') || new Date().toISOString().slice(0, 10)}"></label>
        <label class="f">Status<select name="status">${Object.entries(STATUS).map(([k, s]) => `<option value="${k}" ${(val('status') || 'draft') === k ? 'selected' : ''}>${s}</option>`).join('')}</select></label>
        <label class="f">Order <small>(lower comes first)</small><input type="number" name="order" value="${val('order') ?? 100}"></label>
      </div></section>
      <datalist id="genre-list">${allGenres.map(x => `<option value="${esc(x)}">`).join('')}</datalist>
      ${g ? mediaSection(g) + filesSection(g) : newMediaSection() + filesSection(null)}
    </div>
    <div class="dlg-foot">
      ${g ? `<a class="btn soft left" href="/game/${g.slug}/" target="_blank">Preview page ↗</a>` : ''}
      <button class="btn soft" type="button" data-close ${working ? 'disabled' : ''}>${g ? 'Close' : 'Cancel'}</button>
      <button class="btn green" type="submit" ${working ? 'disabled' : ''}>${g ? 'Save' : 'Create game'}</button>
    </div>
  </form>`;
  const form = $('#form', d);
  if (!g) {
    const t = form.elements.title, s = form.elements.slug;
    if (staged.fields.slugTouched) s.dataset.touched = 1;
    t.addEventListener('input', () => { if (!s.dataset.touched) s.value = slugify(t.value); staged.fields.slug = s.value; });
    s.addEventListener('input', () => { s.dataset.touched = 1; staged.fields.slugTouched = true; });
    // remember what's typed, so picking a file (which redraws the form) loses nothing
    form.addEventListener('input', e => {
      const el = e.target;
      if (el.name && el.name in form.elements && !el.dataset.stage) staged.fields[el.name] = el.type === 'checkbox' ? el.checked : el.value;
    });
    form.addEventListener('change', e => { if (e.target.name === 'status') staged.fields.status = e.target.value; });
  }
  form.addEventListener('submit', saveDetails);
}

// ---------- the new-game form: images and game files picked up front ----------
function newMediaSection() {
  return `<section class="sec"><h3>Images</h3>
    <div class="cover-box">
      ${staged.cover ? `<img src="${staged.cover.url}" alt="Cover">` : '<div class="ph">No cover yet</div>'}
      <div>
        <b>Cover</b><p class="note">Shown on cards and at the top of the game page. 16:9, about 1280×720.</p>
        <label class="btn small dark">${staged.cover ? 'Change cover' : 'Choose cover'}<input type="file" accept="image/jpeg,image/png,image/webp,image/gif" data-stage="cover" hidden></label>
      </div>
    </div>
    <p class="sub-h"><b>Screenshots</b> <span class="note">optional, shown on the game page</span></p>
    <div class="ashots">${staged.shots.map((x, i) => `<div class="shot"><img src="${x.url}" alt=""><div class="tools">
      ${i ? `<button type="button" data-restage="${i}" data-dir="-1" title="Move left">←</button>` : ''}
      ${i < staged.shots.length - 1 ? `<button type="button" data-restage="${i}" data-dir="1" title="Move right">→</button>` : ''}
      <button type="button" data-unstage="${i}" title="Remove">✕</button></div></div>`).join('')}</div>
    <label class="btn small dark">＋ Add screenshots<input type="file" accept="image/jpeg,image/png,image/webp,image/gif" multiple data-stage="shots" hidden></label>
  </section>`;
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

const size = b => (b > 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
const ENGINE = { html5: 'HTML5', unity: 'Unity', godot: 'Godot' };

const UPLOAD_IC = '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 15V4M7.5 8.5 12 4l4.5 4.5"/><path d="M4.5 14.5v3A2.5 2.5 0 0 0 7 20h10a2.5 2.5 0 0 0 2.5-2.5v-3"/></svg>';
const fmtShort = iso => new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

// The Game files card, for both "Add game" (g = null: files are picked now and
// sent on Create) and "Edit" (uploads go up right away).
function filesSection(g) {
  const adding = !g;
  const live = g && builds.find(b => b.n === g.build);
  const ext = adding ? staged.link : g.external;

  // 2. every build, newest first
  const list = !adding && builds.length ? `<div class="blist">${builds.map(b => {
    const isLive = b.n === g.build, ready = b.state === 'ready';
    return `<div class="brow ${isLive ? 'live' : ''}">
      <span class="bnum">${b.n}</span>
      <span class="binfo"><b>Build ${b.n}</b><small>${fmtShort(b.created_at)} · ${b.files} files · ${size(b.bytes)} · ${ENGINE[b.engine] || esc(b.engine)}${ready ? '' : ' · <i>upload not finished</i>'}</small></span>
      <span class="bact">
        ${isLive ? '<span class="pill published">Live</span>' : ''}
        ${ready ? `<a class="btn small soft2" href="/preview/${g.slug}/${b.n}/" target="_blank" title="Try this build privately">Preview</a>` : ''}
        ${ready && !isLive ? `<button class="btn small green" type="button" data-publish="${b.n}">${g.build && b.n < g.build ? 'Roll back' : 'Publish'}</button>` : ''}
        ${!isLive ? `<button class="btn small soft2 icon" type="button" data-delbuild="${b.n}" title="Delete build ${b.n}" aria-label="Delete build ${b.n}">${ic('trash', 16)}</button>` : ''}
      </span></div>`;
  }).join('')}</div>` : '';

  const up = progress ? `<div class="upload"><div class="ubar"><i style="width:${Math.round(progress.done / Math.max(1, progress.total) * 100)}%"></i></div><span class="note">${esc(progress.label)}</span></div>` : '';

  // 3. a new build: drop it, or pick a .zip / folder
  const pick = adding && staged.build ? `<div class="filechip"><span class="fc-ic">📦</span><span><b>${esc(staged.build.label)}</b><small>${staged.build.files.length} files · ${size(staged.build.bytes)} · ${ENGINE[staged.build.engine]} · uploads when you create the game</small></span><button class="x" type="button" data-unbuild aria-label="Remove">✕</button></div>`
    : adding && staged.buildError ? `<div class="filechip bad"><span class="fc-ic">⚠</span><span><b>That build can't be used</b><small>${esc(staged.buildError)}</small></span><button class="x" type="button" data-unbuild aria-label="Dismiss">✕</button></div>` : '';
  const attr = adding ? 'data-stage' : 'data-up';
  const drop = `${pick || `<div class="drop ${progress ? 'busy' : ''}" data-drop>
      <span class="drop-ic">${UPLOAD_IC}</span>
      <b>${adding ? 'Add the game build' : 'Upload a new build'}</b>
      <span class="muted">Drop a .zip or the build folder here</span>
      <span class="drop-btns">
        <label class="btn small dark">Choose .zip<input type="file" accept=".zip,application/zip" ${attr}="zip" hidden></label>
        <label class="btn small soft2">Choose folder<input type="file" webkitdirectory ${attr}="folder" hidden></label>
      </span>
    </div>`}
    <div class="drop-foot">
      <span class="muted">${!adding && g.status === 'maintenance' ? 'Goes live when the game is Published again.' : 'Goes live as soon as it’s uploaded.'}</span>
      <button class="linkbtn" type="button" data-tab="link">Hosted elsewhere? Use a link</button>
    </div>
    <details class="req"><summary>What should I upload?</summary>
      <ul>
        <li>The <b>built</b> game with <code>index.html</code> at the top: Vite's <code>dist/</code>, Unity's WebGL build, Godot's Web export, any HTML5 export.</li>
        <li>It must use <b>relative paths</b> (it runs at <code>/games/${esc(g ? g.slug : staged.fields.slug || 'your-game')}/</code>). Vite: <code>base: './'</code>.</li>
        <li>Up to 95 MB per file. Older builds stay in the list, so you can roll back.</li>
      </ul>
    </details>`;

  const link = `<div class="linkbox">
      <label class="f full">Game link <small>(itch.io, an app store, another site: Play opens it)</small><input name="external" ${adding ? 'data-stage="link"' : ''} value="${esc(ext)}" placeholder="https://…"></label>
      <div class="drop-foot">
        ${adding ? '' : `<button class="btn small green" type="button" data-savelink>Save link</button>${g.external ? ' <button class="btn small soft2" type="button" data-clearlink>Stop using a link</button>' : ''}`}
        <button class="linkbtn" type="button" data-tab="upload">← Upload game files instead</button>
      </div>
    </div>`;

  return `<section class="sec files"><h3>Game files</h3>${list}${up}${tab === 'link' ? link : drop}</section>`;
}
const host = u => { try { return new URL(u).host; } catch { return u; } };

// ---------- uploading a build ----------
const MAX_FILE = 95 * 1024 * 1024;
async function uploadBuild(g, files) {
  const list = topLevel(files);
  const big = list.find(f => f.size > MAX_FILE);
  if (big) throw new Error(`${big.path} is ${size(big.size)}: one file can be 95 MB at most.`);
  const bytes = list.reduce((n, f) => n + f.size, 0);
  const engine = engineOf(list);
  progress = { done: 0, total: list.length, label: `Starting build (${list.length} files, ${size(bytes)})…` }; renderEditor();
  const { n } = await api('POST', `/games/${g.slug}/builds`, { files: list.length, bytes, engine });
  // a few files at a time
  const queue = [...list];
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (queue.length) {
      const f = queue.shift();
      const path = f.path.split('/').map(encodeURIComponent).join('/');
      await api('PUT', `/games/${g.slug}/builds/${n}/files/${path}`, await f.blob(), { 'content-type': 'application/octet-stream' });
      progress.done++;
      progress.label = `Uploading build ${n}: ${progress.done} / ${progress.total} files`;
      const bar = $('#editor .ubar i'); if (bar) bar.style.width = Math.round(progress.done / progress.total * 100) + '%';
      const lab = $('#editor .upload .note'); if (lab) lab.textContent = progress.label;
    }
  }));
  // a new build is the live build straight away (older ones stay for rolling back)
  const next = await api('POST', `/games/${g.slug}/builds/${n}/finish`, { publish: true });
  return { next, n, engine, live: true };
}

async function saveDetails(e) {
  e.preventDefault();
  if (working) return;
  const f = e.target, v = n => f.elements[n].value;
  const data = {
    title: v('title'), tagline: v('tagline'), description: v('description'), genres: v('genres'), tags: v('tags'),
    controls: v('controls'), released: v('released'), status: v('status'), order: v('order'),
  };
  // featuring a game is done with the ★ in the games list
  if (current) {
    await busy(f, () => api('PUT', `/games/${current.slug}`, data));
    $('#editor').close();
    toast(`Saved ${data.title}`);
    return refresh();
  }

  // a new game: create it, then send the picked images and game files
  if (tab === 'link' && staged.link && !/^https?:\/\//i.test(staged.link)) return toast('Enter a full game link starting with https://', true);
  const slug = v('slug') || slugify(v('title'));
  current = await busy(f, () => api('POST', '/games', { ...data, slug, external: tab === 'link' ? staged.link : '' }));
  const steps = [];
  working = true;
  try {
    if (staged.cover) { progress = { done: 0, total: 1, label: 'Uploading the cover…' }; renderEditor(); current = await upload('PUT', `/games/${slug}/cover`, staged.cover.file); steps.push('cover'); }
    for (const [i, x] of staged.shots.entries()) { progress = { done: i, total: staged.shots.length, label: `Uploading screenshot ${i + 1} of ${staged.shots.length}…` }; renderEditor(); current = await upload('POST', `/games/${slug}/screenshots`, x.file); }
    if (staged.shots.length) steps.push(`${staged.shots.length} screenshot${staged.shots.length > 1 ? 's' : ''}`);
    if (tab !== 'link' && staged.build) { const r = await uploadBuild(current, staged.build.files); current = r.next; steps.push(`build ${r.n}${r.live ? ' (live)' : ''}`); }
  } catch (x) {
    // the game exists now: stay in its editor so the rest can be retried
    working = false; progress = null; staged = null;
    await refresh();
    current = games.find(g => g.slug === slug) || current;
    await loadBuilds();
    renderEditor();
    return toast(`${data.title} was created, but an upload failed: ${x.message} Try that part again here.`, true);
  }
  working = false; progress = null;
  [staged.cover, ...staged.shots].forEach(x => x && URL.revokeObjectURL(x.url));
  staged = null;
  $('#editor').close();
  toast(`Added ${data.title}${steps.length ? ' with ' + steps.join(', ') : ''} ✓`);
  await refresh();
}

// editor clicks + uploads
$('#editor').addEventListener('click', async e => {
  const t = e.target;
  if (t.closest('[data-close]')) { if (!working) $('#editor').close(); return; }
  if (!current && staged) {
    if (t.dataset.tab) { tab = t.dataset.tab; return renderEditor(); }
    if (t.dataset.unstage) { const [x] = staged.shots.splice(+t.dataset.unstage, 1); URL.revokeObjectURL(x.url); return renderEditor(); }
    if (t.dataset.restage) { const i = +t.dataset.restage, j = i + +t.dataset.dir; [staged.shots[i], staged.shots[j]] = [staged.shots[j], staged.shots[i]]; return renderEditor(); }
    if ('unbuild' in t.dataset) { staged.build = null; staged.buildError = ''; return renderEditor(); }
    return;
  }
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
  if ('savelink' in t.dataset || 'clearlink' in t.dataset) {
    const link = 'clearlink' in t.dataset ? '' : $('[name=external]').value.trim();
    if ('savelink' in t.dataset && !/^https?:\/\//i.test(link)) return toast('Enter a full link starting with https://', true);
    return done(await busy(fs, () => api('PUT', `/games/${g.slug}`, { external: link })), link ? 'Link saved' : 'Link removed');
  }
  if (t.dataset.publish) {
    const n = +t.dataset.publish, back = g.build && n < g.build;
    if (!await ask(back ? `Roll back to build ${n}?` : `Publish build ${n}?`, `Players get build ${n} from their next visit. ${g.build ? `Build ${g.build} stays, so you can switch back any time.` : ''}`, back ? 'Roll back' : 'Publish', '', 'green')) return;
    current = await busy(fs, () => api('POST', `/games/${g.slug}/builds/${n}/publish`));
    await loadBuilds(); toast(`Build ${n} is live`); await refresh(); return renderEditor();
  }
  if (t.closest('[data-delbuild]')) {
    const n = +t.closest('[data-delbuild]').dataset.delbuild;
    if (!await ask(`Delete build ${n}?`, 'Its files are removed from storage for good. You can always upload the game again as a new build.', 'Delete build')) return;
    await busy(fs, () => api('DELETE', `/games/${g.slug}/builds/${n}`));
    await loadBuilds(); toast(`Build ${n} deleted`); return renderEditor();
  }
});

// ---------- a build arrives: picked (.zip or folder) or dropped ----------
const fromFolderInput = files => files.filter(f => !isJunk(f.webkitRelativePath)).map(f => ({ path: f.webkitRelativePath, size: f.size, blob: () => f }));

// Adding a game: check it and keep it until Create. Editing: upload it now.
async function takeBuild(getFiles, label) {
  if (staged && !current) {
    staged.build = null; staged.buildError = '';
    try {
      const list = topLevel(await getFiles());
      const big = list.find(f => f.size > MAX_FILE);
      if (big) throw new Error(`${big.path} is ${size(big.size)}: one file can be 95 MB at most.`);
      staged.build = { files: list, bytes: list.reduce((n, f) => n + f.size, 0), engine: engineOf(list), label };
    } catch (x) { staged.buildError = x.message; }
    return renderEditor();
  }
  if (!current || working) return;
  working = true;
  try {
    const { next, n, live } = await uploadBuild(current, await getFiles());
    current = next; progress = null;
    await loadBuilds();
    working = false;
    renderEditor();
    toast(current.status === 'maintenance' ? `Build ${n} is uploaded. Players get it when the game is Published again.` : `Build ${n} is uploaded and live ✓`);
    await refresh();
  } catch (x) {
    progress = null;
    toast(x.message, true);
    await loadBuilds();
  }
  working = false;
  renderEditor();
}

// a dropped .zip, or a dropped folder (read with the browser's entry API)
async function dropped(dt) {
  const entries = [...dt.items].map(i => i.webkitGetAsEntry?.()).filter(Boolean);
  if (entries.length === 1 && entries[0].isFile && /\.zip$/i.test(entries[0].name)) {
    const zip = dt.files[0];
    return { get: () => readZip(zip), label: zip.name };
  }
  const readDir = d => new Promise((res, rej) => { const r = d.createReader(), all = []; const next = () => r.readEntries(es => (es.length ? (all.push(...es), next()) : res(all)), rej); next(); });
  const fileOf = e => new Promise((res, rej) => e.file(res, rej));
  const get = async () => {
    const out = [];
    const walk = async (e, prefix) => {
      if (e.isFile) { const f = await fileOf(e); out.push({ path: prefix + e.name, size: f.size, blob: () => f }); }
      else for (const c of await readDir(e)) await walk(c, prefix + e.name + '/');
    };
    for (const e of entries) await walk(e, '');
    return out.filter(f => !isJunk(f.path));
  };
  return { get, label: entries.length === 1 ? entries[0].name + (entries[0].isDirectory ? '/' : '') : `${entries.length} items` };
}
$('#editor').addEventListener('dragover', e => {
  const z = e.target.closest('[data-drop]');
  if (!z) return;
  e.preventDefault();
  z.classList.add('over');
});
$('#editor').addEventListener('dragleave', e => { const z = e.target.closest('[data-drop]'); if (z && !z.contains(e.relatedTarget)) z.classList.remove('over'); });
$('#editor').addEventListener('drop', async e => {
  const z = e.target.closest('[data-drop]');
  if (!z) return;
  e.preventDefault();
  z.classList.remove('over');
  const d = await dropped(e.dataTransfer);
  takeBuild(d.get, d.label);
});

$('#editor').addEventListener('change', async e => {
  const st = e.target.closest('[data-stage]');
  if (st && staged) {
    const kind = st.dataset.stage, files = [...(st.files || [])];
    if (kind === 'link') { staged.link = st.value.trim(); return; }
    if (!files.length) return;
    if (kind === 'cover') { if (staged.cover) URL.revokeObjectURL(staged.cover.url); staged.cover = { file: files[0], url: URL.createObjectURL(files[0]) }; }
    if (kind === 'shots') staged.shots.push(...files.map(f => ({ file: f, url: URL.createObjectURL(f) })));
    if (kind === 'zip') return takeBuild(() => readZip(files[0]), files[0].name);
    if (kind === 'folder') return takeBuild(() => fromFolderInput(files), files[0].webkitRelativePath.split('/')[0] + '/');
    return renderEditor();
  }
  const inp = e.target.closest('input[type=file][data-up]');
  if (!inp || !current || !inp.files.length) return;
  const g = current, fs = inp.closest('.sec'), kind = inp.dataset.up, files = [...inp.files];
  if (kind === 'zip') return takeBuild(() => readZip(files[0]), files[0].name);
  if (kind === 'folder') return takeBuild(() => fromFolderInput(files), files[0].webkitRelativePath.split('/')[0] + '/');
  let next;
  if (kind === 'cover') next = await busy(fs, () => upload('PUT', `/games/${g.slug}/cover`, files[0]));
  else for (const f of files) next = await busy(fs, () => upload('POST', `/games/${g.slug}/screenshots`, f));
  current = next; toast('Uploaded'); await refresh(); renderEditor();
});
// Esc can't close the popup while files are uploading
$('#editor').addEventListener('cancel', e => { if (working) e.preventDefault(); });

start().catch(e => toast(e.message, true));
