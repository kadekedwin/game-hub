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
  if (!r.ok) throw Object.assign(new Error(out.error || r.statusText), { log: out.log });
  return out;
}
const upload = (method, path, file) => api(method, path, file, { 'content-type': file.type || 'application/octet-stream', 'x-filename': file.name });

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

function renderList() {
  const el = $('#list');
  if (!games.length) { el.innerHTML = `<div class="empty"><p>No games yet.</p><button class="btn primary" data-act="add">+ Add your first game</button></div>`; return; }
  el.innerHTML = games.map(g => {
    const w = warnings(g);
    return `<div class="row ${g.status === 'published' ? '' : 'off'}" data-slug="${g.slug}">
      ${g.cover ? `<img class="cv" src="${media(g, g.cover)}" alt="">` : `<div class="cv" style="background:hsl(${[...g.slug].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7)} 60% 55%)">${esc(g.title[0])}</div>`}
      <div>
        <h3>${esc(g.title)} <span class="pill ${g.status}">${STATUS[g.status]}</span></h3>
        <div class="meta">/${g.slug} · ${esc(g.genres.join(', ') || 'no genre')} · ${g.external ? 'external link' : g.hasBuild ? `build from ${when(g.builtAt)}` : 'no build'}</div>
        ${w.length ? `<div class="warns">⚠ ${w.join(' · ')}</div>` : ''}
      </div>
      <div class="ctl">
        <button class="star ${g.featured ? 'on' : ''}" data-act="feature" title="${g.featured ? 'Featured (click to unfeature)' : 'Feature on the home page'}">★</button>
        <select data-act="status" aria-label="Status">${Object.entries(STATUS).map(([k, v]) => `<option value="${k}" ${k === g.status ? 'selected' : ''}>${v}</option>`).join('')}</select>
        <a class="btn small" href="/game/${g.slug}/" target="_blank">View</a>
        ${g.playable ? `<a class="btn small" href="${g.external ? esc(g.external) : `/play/${g.slug}/`}" target="_blank">Play</a>` : ''}
        <button class="btn small" data-act="edit">Edit</button>
        <button class="btn small danger" data-act="delete">Delete</button>
      </div>
    </div>`;
  }).join('');
}

document.addEventListener('click', async e => {
  const b = e.target.closest('[data-act]');
  if (!b || b.tagName === 'SELECT') return;
  const row = b.closest('.row'), slug = row?.dataset.slug, g = games.find(x => x.slug === slug);
  const act = b.dataset.act;
  if (act === 'add') return openEditor(null);
  if (act === 'site') return openSite();
  if (act === 'edit') return openEditor(slug);
  if (act === 'feature') {
    await busy(row, () => api('PUT', `/games/${slug}`, { featured: !g.featured }));
    return refresh();
  }
  if (act === 'delete') {
    if (!confirm(`Delete "${g.title}"?\n\nIt disappears from the site after you publish. The folder is moved to .trash/ in this project, so you can still get it back.\n\nTip: to take it down for a while instead, set the status to Hidden.`)) return;
    await busy(row, () => api('DELETE', `/games/${slug}`));
    toast(`Deleted ${g.title} (moved to .trash/)`);
    return refresh();
  }
});
document.addEventListener('change', async e => {
  const s = e.target.closest('select[data-act=status]');
  if (!s) return;
  const row = s.closest('.row');
  await busy(row, () => api('PUT', `/games/${row.dataset.slug}`, { status: s.value }));
  toast(`Status: ${STATUS[s.value]}`);
  refresh();
});

// ---------- site settings ----------
async function openSite() {
  const d = $('#site'), s = await api('GET', '/site');
  d.innerHTML = `<form method="dialog">
    <div class="dlg-head"><h2>Site settings</h2><button class="btn small" value="cancel">✕</button></div>
    <div class="dlg-body"><div class="grid2">
      <label class="f full">Site name<input name="title" value="${esc(s.title)}" required></label>
      <label class="f full">Tagline<input name="tagline" value="${esc(s.tagline)}"></label>
      <label class="f full">Made by <small>(shown in the footer; optional)</small><input name="author" value="${esc(s.author)}"></label>
    </div></div>
    <div class="dlg-foot"><button class="btn" value="cancel">Cancel</button><button class="btn primary" value="save">Save</button></div>
  </form>`;
  d.showModal();
  d.onclose = async () => {
    if (d.returnValue !== 'save') return;
    const f = new FormData($('form', d));
    await busy(null, () => api('PUT', '/site', Object.fromEntries(f)));
    toast('Saved'); refresh();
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
    <div class="dlg-head"><h2>${g ? `Edit · ${esc(g.title)}` : 'Add a game'}</h2><button class="btn small" type="button" data-close>✕</button></div>
    <div class="dlg-body">
      <fieldset><legend>Details</legend><div class="grid2">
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
        <label class="check"><input type="checkbox" name="featured" ${g?.featured ? 'checked' : ''}> Featured on the home page</label>
      </div></fieldset>
      <datalist id="genre-list">${allGenres.map(x => `<option value="${esc(x)}">`).join('')}</datalist>
      ${g ? mediaSection(g) + filesSection(g) : '<p class="note">After you create the game you can add its cover, screenshots and game files.</p>'}
    </div>
    <div class="dlg-foot">
      ${g ? `<a class="btn left" href="/game/${g.slug}/" target="_blank">Preview page ↗</a>` : ''}
      <button class="btn" type="button" data-close>${g ? 'Close' : 'Cancel'}</button>
      <button class="btn primary" type="submit">${g ? 'Save details' : 'Create game'}</button>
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
  return `<fieldset><legend>Images</legend>
    <div class="cover-box">
      ${g.cover ? `<img src="${media(g, g.cover)}" alt="Cover">` : '<div class="ph">No cover yet</div>'}
      <div>
        <b>Cover</b><p class="note">Shown on cards and at the top of the game page. 16:9, about 1280×720.</p>
        <label class="btn small">${g.cover ? 'Replace cover' : 'Upload cover'}<input type="file" accept="image/*" data-up="cover" hidden></label>
      </div>
    </div>
    <p style="margin:16px 0 8px"><b>Screenshots</b> <span class="note">(optional, shown on the game page)</span></p>
    <div class="shots">${g.screenshots.map((s, i) => `<div class="shot"><img src="${media(g, s)}" alt=""><div class="tools">
      ${i ? `<button type="button" data-shot="${s}" data-dir="-1" title="Move left">←</button>` : ''}
      ${i < g.screenshots.length - 1 ? `<button type="button" data-shot="${s}" data-dir="1" title="Move right">→</button>` : ''}
      <button type="button" data-shot="${s}" data-del title="Remove">✕</button></div></div>`).join('')}</div>
    <label class="btn small">+ Add screenshots<input type="file" accept="image/*" multiple data-up="shots" hidden></label>
  </fieldset>`;
}

function filesSection(g) {
  const src = g.source || {};
  const state = g.external ? `<div class="state ok">🔗 Opens <b>${esc(g.external)}</b></div>`
    : g.hasBuild ? `<div class="state ok"><span>✅ Game files installed · ${when(g.builtAt)}</span><span><a class="btn small" href="/play/${g.slug}/" target="_blank">Play ↗</a> <button class="btn small danger" type="button" data-rmbuild>Remove files</button></span></div>`
    : '<div class="state no">No game files yet: players will see "Coming soon".</div>';
  return `<fieldset><legend>Game files</legend>
    ${state}
    <div class="tabs">
      <button type="button" data-tab="zip" class="${tab === 'zip' ? 'on' : ''}">Upload a .zip</button>
      <button type="button" data-tab="project" class="${tab === 'project' ? 'on' : ''}">From a project folder</button>
      <button type="button" data-tab="link" class="${tab === 'link' ? 'on' : ''}">External link</button>
    </div>
    ${tab === 'zip' ? `<p class="note">Zip the <b>built</b> game (the folder with <code>index.html</code>, e.g. Vite's <code>dist/</code>). It's served at <code>/games/${g.slug}/</code>, so it must use relative paths (Vite: <code>base: './'</code>).</p>
      <label class="btn small" style="margin-top:8px">Choose .zip…<input type="file" accept=".zip,application/zip" data-up="zip" hidden></label>` : ''}
    ${tab === 'project' ? `<p class="note">Best for your own games: builds the project on this computer and copies the output in. Use it again (or <code>npm run sync</code>) after you change the game. The folder path is stored only on this computer.</p>
      <div class="grid2" style="margin-top:10px">
        <label class="f full">Project folder<input name="project" value="${esc(src.project || '')}" placeholder="~/Code/my-game"></label>
        <label class="f">Build command<input name="command" value="${esc(src.command || 'npm run build')}"></label>
        <label class="f">Output folder<input name="output" value="${esc(src.output || 'dist')}"></label>
      </div>
      <p><button class="btn small primary" type="button" data-build>Build &amp; import</button> <span class="note" id="build-msg"></span></p>
      <div id="build-log"></div>` : ''}
    ${tab === 'link' ? `<p class="note">For games hosted somewhere else (itch.io, an app store, another site). The Play button opens this link.</p>
      <div class="grid2" style="margin-top:10px"><label class="f full">Game URL<input name="external" value="${esc(g.external)}" placeholder="https://…"></label></div>
      <p><button class="btn small primary" type="button" data-savelink>Save link</button>${g.external ? ' <button class="btn small" type="button" data-clearlink>Stop using a link</button>' : ''}</p>` : ''}
  </fieldset>`;
}

async function saveDetails(e) {
  e.preventDefault();
  const f = e.target, v = n => f.elements[n].value;
  const data = {
    title: v('title'), tagline: v('tagline'), description: v('description'), genres: v('genres'), tags: v('tags'),
    controls: v('controls'), released: v('released'), status: v('status'), order: v('order'), featured: f.elements.featured.checked,
  };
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
  const fs = t.closest('fieldset');
  const done = async (next, msg) => { current = next; if (msg) toast(msg); await refresh(); renderEditor(); };
  if (t.dataset.tab) { tab = t.dataset.tab; return renderEditor(); }
  if (t.dataset.shot) {
    const name = t.dataset.shot;
    if ('del' in t.dataset) return done(await busy(fs, () => api('DELETE', `/games/${g.slug}/screenshots/${name}`)), 'Screenshot removed');
    return done(await busy(fs, () => api('PATCH', `/games/${g.slug}/screenshots/${name}`, { dir: +t.dataset.dir })));
  }
  if ('rmbuild' in t.dataset) {
    if (!confirm('Remove the game files? The game shows "Coming soon" until you add new ones.')) return;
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
  const g = current, fs = inp.closest('fieldset'), kind = inp.dataset.up;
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

refresh().catch(e => toast(e.message, true));
