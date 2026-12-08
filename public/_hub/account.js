// Player accounts on the hub's pages: the Sign in button / account menu, the
// profile page, and copying favourites + playtime to the account.
//
// Game progress isn't handled here: games save straight to the server (for
// guests too), see docs/GAME-RULES.md.
// Favourites + playtime (hub.favs, hub.stats) live in this browser; signed in,
// they're copied to the account too: only one side has them → copy over; only
// one side changed since this browser last synced → that side wins; both
// changed → merged.
(() => {
  const $ = s => document.querySelector(s);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ls = {
    get: k => { try { return localStorage.getItem(k); } catch { return null; } },
    set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* storage blocked */ } },
    del: k => { try { localStorage.removeItem(k); } catch { /* storage blocked */ } },
    keys: () => { try { return Object.keys(localStorage); } catch { return []; } },
  };
  const parse = (s, d) => { try { return JSON.parse(s) ?? d; } catch { return d; } };
  const META = 'hub.sync';
  const device = ls.get('hub.device') || (() => { const d = Math.random().toString(36).slice(2, 10); ls.set('hub.device', d); return d; })();

  async function api(method, path, body, { keepalive = false } = {}) {
    const r = await fetch('/api/player' + path, {
      method, credentials: 'same-origin', keepalive,
      headers: { 'x-hub-player': '1', ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  }

  // ---------- favourites + playtime in this browser ----------
  function collect() {
    const favs = parse(ls.get('hub.favs'), []);
    const stats = parse(ls.get('hub.stats'), null);
    const empty = !favs.length && !(stats && stats.games && Object.keys(stats.games).length);
    return { empty, data: { favs, stats: stats || { total: 0, sessions: 0, games: {} } } };
  }
  function apply(data) {
    ls.set('hub.favs', JSON.stringify(data.favs || []));
    ls.set('hub.stats', JSON.stringify(data.stats || { total: 0, sessions: 0, games: {} }));
  }
  // favourites: both lists; playtime: the larger count of each, never added twice
  function mergeHub(a, b) {
    const favs = [...new Set([...(b.favs || []), ...(a.favs || [])])];
    const games = { ...(b.stats?.games || {}) };
    for (const [slug, g] of Object.entries(a.stats?.games || {})) {
      const o = games[slug];
      games[slug] = !o ? g : {
        sec: Math.max(g.sec || 0, o.sec || 0), sessions: Math.max(g.sessions || 0, o.sessions || 0),
        first: Math.min(g.first || Infinity, o.first || Infinity) === Infinity ? 0 : Math.min(g.first || Infinity, o.first || Infinity),
        last: Math.max(g.last || 0, o.last || 0),
      };
    }
    const list = Object.values(games);
    return { favs, stats: { total: list.reduce((n, g) => n + (g.sec || 0), 0), sessions: list.reduce((n, g) => n + (g.sessions || 0), 0), games } };
  }
  async function hash(data) {
    const s = JSON.stringify(data, (k, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort()) : v));
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
    return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 24);
  }

  // ---------- sync ----------
  let me = null, meta = null, syncing = false;
  const loadMeta = () => { const m = parse(ls.get(META), null); return m && m.player === me.id ? m : { player: me.id, scopes: {} }; };
  const saveMeta = () => ls.set(META, JSON.stringify(meta));

  async function upload(local, baseRev, { keepalive = false } = {}) {
    const r = await api('PUT', '/saves/hub', { data: local.data, baseRev, device }, { keepalive });
    if (r.status === 200) { meta.scopes.hub = { rev: r.body.rev, hash: await hash(local.data) }; saveMeta(); return true; }
    return r.status === 409 ? 'conflict' : false;
  }

  // the full check: on every page load while signed in, and after a conflict
  async function syncAll() {
    if (syncing) return;
    syncing = true;
    let changed = false;
    try {
      const saves = await api('GET', '/saves');
      if (saves.status !== 200) return;
      meta = loadMeta();
      const srv = (saves.body || [])[0], local = collect(), m = meta.scopes.hub;
      if (!srv && local.empty) return;
      const lh = await hash(local.data);
      if (!srv) { await upload(local, 0); return; }
      const sh = await hash(srv.data);
      const take = () => { apply(srv.data); meta.scopes.hub = { rev: srv.rev, hash: sh }; changed = true; };
      if (lh === sh) meta.scopes.hub = { rev: srv.rev, hash: lh };          // the same on both sides
      else if (local.empty) take();                                          // only the account has them
      else if (m && m.rev === srv.rev) await upload(local, srv.rev);         // only this browser changed
      else if (m && m.hash === lh) take();                                   // only the account changed
      else { const merged = { data: mergeHub(local.data, srv.data) }; apply(merged.data); await upload(merged, srv.rev); changed = true; }
      saveMeta();
    } finally { syncing = false; }
    if (changed) afterChange();
  }

  // small, frequent check while signed in: upload what changed here
  async function pushChanges({ keepalive = false } = {}) {
    if (!me || syncing || !meta) return;
    const local = collect(), m = meta.scopes.hub;
    if (local.empty || (m && m.hash === await hash(local.data))) return;
    if ((await upload(local, m ? m.rev : 0, { keepalive })) === 'conflict' && !keepalive) syncAll();
  }

  // favourites / playtime came from the account: show them. Never more than
  // one automatic reload in a row, whatever happens; never while a game is open.
  function afterChange() {
    if (window.__GAME__ || sessionStorage.getItem('hub.reloaded')) return;
    sessionStorage.setItem('hub.reloaded', '1');
    location.reload();
  }

  // ---------- after signing in: progress from playing as a guest ----------
  const ago = iso => {
    const s = (Date.now() - Date.parse(iso)) / 1000;
    if (!(s >= 0)) return '';
    if (s < 90) return 'just now';
    if (s < 3600) return `${Math.round(s / 60)} min ago`;
    if (s < 86400) return `${Math.round(s / 3600)} h ago`;
    const d = Math.round(s / 86400);
    return d === 1 ? 'yesterday' : `${d} days ago`;
  };
  // The account already had its own progress in a game this browser also played
  // as a guest: the account's stays, the guest's was kept as an earlier save.
  // Ask which one to continue with.
  async function guestPick(ids) {
    const r = await api('GET', '/report');
    if (r.status !== 200) return;
    const list = ids.map(id => r.body.backups.find(b => b.id === id)).filter(Boolean)
      .map(b => ({ b, g: r.body.games.find(g => g.slug === b.scope) })).filter(x => x.g?.save);
    if (!list.length) return;
    const d = dialog();
    let restored = false;
    await new Promise(done => {
      const draw = () => {
        const { b, g } = list[0];
        d.innerHTML = `<div class="hd-body">
          <h2>Which ${esc(g.title)} progress?</h2>
          <p class="muted">You played <b>${esc(g.title)}</b> as a guest on this device, and your account has its own progress. Which one do you want to continue?</p>
          <div class="pick">
            <button type="button" data-keep="account"><b>Your account</b><span>${esc(g.save.summary || 'Saved progress')}</span><small>saved ${esc(ago(g.save.updatedAt))}</small></button>
            <button type="button" data-keep="guest"><b>As a guest</b><span>${esc(b.summary || 'Saved progress')}</span><small>on this device, ${esc(ago(b.saved_at))}</small></button>
          </div>
          <p class="fine">The other one isn't thrown away: it stays under “Earlier saves” on your profile.${list.length > 1 ? ` (${list.length - 1} more game${list.length > 2 ? 's' : ''} after this.)` : ''}</p>
        </div>`;
      };
      d.addEventListener('cancel', e => e.preventDefault()); // a choice is needed
      d.addEventListener('click', async e => {
        const btn = e.target.closest('[data-keep]');
        if (!btn) return;
        d.classList.add('busy');
        if (btn.dataset.keep === 'guest') {
          const res = await api('POST', `/backups/${list[0].b.id}/restore`);
          if (res.status === 200) restored = true; else toast(res.body.error || "That didn't work. You can still pick it on your profile.");
        }
        d.classList.remove('busy');
        list.shift();
        if (list.length) draw(); else { d.close(); d.remove(); done(); }
      });
      draw();
      d.showModal();
    });
    // an open game shows the progress picked
    if (restored) { const f = $('#game'); if (f) f.contentWindow.location.reload(); }
    const profile = document.querySelector('[data-profile]');
    if (profile) renderProfile(profile, true);
  }

  // ---------- small UI helpers ----------
  function dialog(cls = '') { const d = document.createElement('dialog'); d.className = 'hub-dialog ' + cls; document.body.appendChild(d); return d; }
  // `typed`: the confirm button stays locked until exactly this text is typed
  function confirmBox(title, text, ok, { check = '', tone = 'dark', typed = '' } = {}) {
    return new Promise(res => {
      const d = dialog('narrow');
      d.innerHTML = `<form method="dialog" class="hd-body"><h2>${esc(title)}</h2><p class="muted">${text}</p>
        ${check ? `<label class="hd-check"><input type="checkbox" name="also"> ${check}</label>` : ''}
        ${typed ? `<label class="hd-typed">Type <b>${esc(typed)}</b> to confirm<input name="typed" autocomplete="off" spellcheck="false" autocapitalize="off"></label>` : ''}
        <div class="hd-btns"><button class="btn soft" value="no">Cancel</button><button class="btn ${tone}" value="yes" ${typed ? 'disabled' : ''}>${esc(ok)}</button></div></form>`;
      const yes = d.querySelector('[value=yes]'), inp = d.querySelector('[name=typed]');
      const matches = () => !inp || inp.value.trim().toLowerCase() === typed.toLowerCase();
      if (inp) {
        inp.addEventListener('input', () => { yes.disabled = !matches(); });
        inp.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); if (matches()) d.close('yes'); } });
      }
      d.addEventListener('close', () => { res(d.returnValue === 'yes' && matches() ? { also: !!d.querySelector('[name=also]')?.checked } : null); d.remove(); });
      d.showModal();
      (inp || d.querySelector('[value=no]')).focus();
    });
  }
  function toast(msg) {
    let t = $('#hub-toast');
    if (!t) { t = document.createElement('div'); t.id = 'hub-toast'; t.setAttribute('role', 'status'); document.body.appendChild(t); }
    t.textContent = msg; t.classList.add('show');
    clearTimeout(t._t); t._t = setTimeout(() => t.classList.remove('show'), 3200);
  }
  const G = '<svg viewBox="0 0 48 48" width="18" height="18" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.3 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3 0 5.8 1.1 7.9 3l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3 0 5.8 1.1 7.9 3l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.3 0-9.7-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>';

  // ---------- the navbar spot ----------
  function render(signInReady) {
    const back = location.pathname + location.search.replace(/[?&]signin=[^&]*/, '').replace(/^&/, '?');
    for (const el of document.querySelectorAll('[data-account]')) {
      if (!me) {
        el.innerHTML = signInReady ? `<a class="signin" href="/auth/google/start?return=${encodeURIComponent(back)}" title="Sign in to keep your saves in your account">${G}<span>Sign in</span></a>` : '';
        continue;
      }
      const initial = esc(([...(me.displayName || me.name || '?').trim()][0] || '?').toUpperCase());
      el.innerHTML = `<button class="avatar" type="button" aria-haspopup="menu" aria-expanded="false" title="${esc(me.name || me.email || 'Your account')}">
          ${me.picture ? `<img src="${esc(me.picture)}" alt="" referrerpolicy="no-referrer">` : `<span>${initial}</span>`}</button>
        <div class="acct-menu" role="menu" hidden>
          <div class="am-who"><b>${esc(me.displayName || me.name || 'Signed in')}</b><small>@${esc(me.username || '')} · ${esc(me.email || '')}</small></div>
          <a href="/profile/" role="menuitem">Your profile</a>
          <a href="/@${esc(me.username || '')}" role="menuitem">Your public page</a>
          <button type="button" role="menuitem" data-acct="nick">Edit name & username</button>
          <button type="button" role="menuitem" data-acct="signout">Sign out</button>
        </div>`;
    }
  }
  document.addEventListener('click', async e => {
    const av = e.target.closest('.avatar');
    for (const m of document.querySelectorAll('.acct-menu')) if (!m.parentElement.contains(e.target) || (av && m.parentElement !== av.parentElement)) { m.hidden = true; m.parentElement.querySelector('.avatar')?.setAttribute('aria-expanded', 'false'); }
    if (av) { const m = av.parentElement.querySelector('.acct-menu'); m.hidden = !m.hidden; av.setAttribute('aria-expanded', String(!m.hidden)); return; }
    const act = e.target.closest('[data-acct]')?.dataset.acct;
    if (act === 'nick') return editProfile();
    if (act === 'signout') {
      if (!await confirmBox('Sign out?', 'Your progress stays in your account: sign in again to continue it. Signed out, this browser plays as a new guest.', 'Sign out')) return;
      await pushChanges();
      ls.del(META);
      await api('POST', '/logout');
      location.reload();
    }
    if (act === 'delete') {
      const r = await confirmBox('Delete your account?', 'Your account and all its game progress, earlier saves included, are erased for good. This can\'t be undone.', 'Delete my account', { tone: 'danger', typed: me.email || 'DELETE' });
      if (!r) return;
      await api('DELETE', '/account');
      ls.del(META);
      location.reload();
    }
  });
  addEventListener('keydown', e => { if (e.key === 'Escape') document.querySelectorAll('.acct-menu').forEach(m => { m.hidden = true; }); });

  // ---------- rankings: "your spot" and your rows ----------
  const signInLink = (label = 'Sign in') => `<a class="signin" href="/auth/google/start?return=${encodeURIComponent(location.pathname + location.search)}">${G}<span>${label}</span></a>`;
  function spot(scope, board, r, signInReady) {
    const cta = signInReady ? signInLink('Sign in to get ranked') : '';
    if (scope === 'hub') {
      if (!r.signedIn) return `<p>Rankings show signed-in players. Sign in, play, and your points show up here.</p>${cta}`;
      if (r.banned) return '<p>You’re hidden from the rankings.</p>';
      if (!r.shown) return '<p>You turned rankings off. <a href="/profile/">Turn them on</a> on your profile.</p>';
      if (!r.hub) return '<p>Get into the top 100 of any game’s ranking to earn points.</p>';
      return `<div class="rk-mine"><span class="rk-pos you">#${r.hub.rank}</span><span><b>${r.hub.points.toLocaleString('en-US')} points</b><small>${r.hub.games.map(x => `#${x.rank} in ${esc(x.title)}`).join(' · ')}</small></span></div>`;
    }
    const me = (r.ranks || []).find(x => x.board === board);
    if (!r.signedIn) return me
      ? `<div class="rk-mine ghost"><span class="rk-pos">#${me.rank}</span><span><b>${esc(me.shown)}</b><small>Your best as a guest</small></span></div><p>Sign in to claim your spot on the ranking.</p>${cta}`
      : `<p>Sign in and play: your best score shows up on the ranking.</p>${cta}`;
    if (!me) return '<p>Play to get on this ranking: your best score counts.</p>';
    if (r.banned) return '<p>You’re hidden from the rankings.</p>';
    if (!r.shown) return `<div class="rk-mine ghost"><span class="rk-pos">#${me.rank}</span><span><b>${esc(me.shown)}</b><small>Where you’d be</small></span></div><p>You turned rankings off. <a href="/profile/">Turn them on</a> on your profile.</p>`;
    return `<div class="rk-mine"><span class="rk-pos you">#${me.rank}</span><span><b>${esc(me.shown)}</b><small>${me.rank <= 100 ? 'Your best, on the ranking' : 'Your best: the top 100 are shown'}</small></span></div>`;
  }
  const markMine = (board, rank) => document.querySelectorAll(`[data-board="${board}"] [data-rank="${rank}"]`).forEach(el => el.classList.add('you'));
  async function fillRanks(signInReady) {
    const boxes = [...document.querySelectorAll('[data-rank-me]')];
    for (const scope of new Set(boxes.map(b => b.dataset.rankMe))) {
      let r;
      try { r = (await api('GET', `/ranks/${scope}`)).body || {}; } catch { r = {}; }
      for (const box of boxes.filter(b => b.dataset.rankMe === scope)) box.innerHTML = spot(scope, box.dataset.board, r, signInReady);
      if (r.shown && r.hub) markMine('hub', r.hub.rank);
      if (r.shown) for (const x of r.ranks || []) markMine(x.board, x.rank);
      // a game page's top 5 already shows you: no need to say it twice
      for (const box of boxes.filter(b => b.dataset.rankMe === scope)) if (box.closest('.rk-top')?.querySelector('.rk-row.you')) box.hidden = true;
    }
  }

  // the avatar colour on rankings (the same as src/render.mjs)
  const nameHue = n => [...String(n)].reduce((h, c) => (h * 31 + c.codePointAt(0)) % 360, 11);
  const GRID_IC = '<span class="pf-empty-ic" aria-hidden="true"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="4" width="6.6" height="6.6" rx="1.8"/><rect x="13.4" y="4" width="6.6" height="6.6" rx="1.8"/><rect x="4" y="13.4" width="6.6" height="6.6" rx="1.8"/><rect x="13.4" y="13.4" width="6.6" height="6.6" rx="1.8"/></svg></span>';
  const TROPHY = '<span class="pf-empty-ic" aria-hidden="true"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 4.5h8V10a4 4 0 0 1-8 0z"/><path d="M8 6.5H5.2v1.2A3.3 3.3 0 0 0 8.4 11M16 6.5h2.8v1.2a3.3 3.3 0 0 1-3.2 3.3M12 14v3.5M8.5 20h7"/></svg></span>';
  // a game without a cover image: the same poster the site draws (src/render.mjs)
  const ncArt = (slug, title) => {
    const words = String(title || '').trim().split(/\s+/).filter(w => /[\p{L}\p{N}]/u.test(w));
    const first = w => [...w.replace(/^[^\p{L}\p{N}]+/u, '')][0] || '';
    return { n: [...slug].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7) % 8, mono: (words.length > 1 ? first(words[0]) + first(words[1]) : first(words[0] || '?')).toUpperCase() };
  };

  // ---------- name + @username: what other players see (never the email) ----------
  // The name is optional (empty: the @username shows). The username can be
  // changed the first time at once (e.g. right after signing up), then once a week.
  const shortDate = iso => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' });
  function editProfile({ welcome = false } = {}) {
    if (!me) return;
    const locked = me.usernameNext;
    const d = dialog('narrow');
    d.innerHTML = `<form method="dialog" class="hd-body">
        <h2>${welcome ? 'Welcome! Meet your username' : 'Name and username'}</h2>
        <p class="muted">${welcome ? 'We picked a random username for you. Keep it, or choose your own now: after that you can change it once a week.' : 'Other players see these on the rankings and on your public page. Never your email.'}</p>
        <div class="pf-preview"><span class="rk-av" data-pav></span><span class="rk-name"><b data-pname></b><small data-phandle></small></span></div>
        <label class="hd-typed"><span>Username</span>
          <span class="hd-at"><span>@</span><input name="username" value="${esc(me.username || '')}" maxlength="24" autocomplete="off" spellcheck="false" autocapitalize="off" ${locked ? 'disabled' : ''}></span>
          <span class="hd-hint" data-uhint>${locked ? `You can change it again on ${esc(shortDate(locked))}.` : '3 to 24 letters, numbers, dots or underscores. Changeable once a week.'}</span>
        </label>
        <label class="hd-typed"><span>Name <span class="hd-opt">(optional)</span></span>
          <input name="nickname" value="${esc(me.nickname || '')}" placeholder="${esc(me.username || '')}" maxlength="20" autocomplete="off" spellcheck="false">
          <span class="hd-hint">Leave it empty to show your username.</span>
        </label>
        <p class="hd-err" data-err hidden></p>
        <div class="hd-btns"><button class="btn soft" type="button" data-no>${welcome ? 'Keep it' : 'Cancel'}</button><button class="btn green" type="submit">Save</button></div>
      </form>`;
    const f = d.querySelector('form'), uin = f.username, nin = f.nickname, hint = d.querySelector('[data-uhint]'), errEl = d.querySelector('[data-err]');
    const wanted = () => uin.value.trim().replace(/^@+/, '').toLowerCase();
    let okName = true, t;
    const preview = () => {
      const u = wanted() || me.username, n = nin.value.trim() || u;
      d.querySelector('[data-pname]').textContent = n;
      d.querySelector('[data-phandle]').textContent = '@' + u;
      const av = d.querySelector('[data-pav]');
      av.textContent = ([...n][0] || '?').toUpperCase();
      av.style.setProperty('--h', nameHue(n));
      errEl.hidden = true;
    };
    uin.oninput = () => {
      preview();
      clearTimeout(t);
      const u = wanted();
      if (u === me.username) { okName = true; hint.className = 'hd-hint'; hint.textContent = 'This is your username now.'; return; }
      okName = false; hint.className = 'hd-hint'; hint.textContent = 'Checking…';
      t = setTimeout(async () => {
        const r = await api('GET', '/username?u=' + encodeURIComponent(u));
        if (wanted() !== u) return;
        okName = !!r.body.ok;
        hint.className = 'hd-hint ' + (okName ? 'ok' : 'bad');
        hint.textContent = okName ? `✓ @${r.body.username} is free` : (r.body.error || "That username can't be used.");
      }, 350);
    };
    nin.oninput = preview;
    preview();
    d.querySelector('[data-no]').onclick = () => d.close();
    f.onsubmit = async e => {
      e.preventDefault();
      const body = { nickname: nin.value };
      if (!locked && wanted() !== me.username) {
        if (!okName) { errEl.textContent = hint.classList.contains('bad') ? hint.textContent : 'Wait a moment: checking that username…'; errEl.hidden = false; return; }
        body.username = wanted();
      }
      const was = me.username;
      const res = await api('PUT', '/profile', body);
      if (res.status !== 200) { errEl.textContent = res.body.error || "That didn't work. Please try again."; errEl.hidden = false; return; }
      me = res.body.player || me;
      d.close();
      // on your old public page: go to the new address
      const pp = document.querySelector('[data-pp]');
      if (pp && pp.dataset.pp === was && me.username !== was) { location.href = '/@' + me.username; return; }
      if (pp && pp.dataset.pp === me.username) { location.reload(); return; }
      render(true);
      toast(body.username ? `You're now @${me.username}` : `Saved: you show as “${me.displayName}”`);
      const profile = document.querySelector('[data-profile]');
      if (profile) renderProfile(profile, true);
    };
    d.addEventListener('close', () => d.remove());
    d.showModal();
    (locked ? nin : uin).focus();
  }

  // your own public page: say so, with a way to edit it
  function ownPage() {
    const pp = document.querySelector('[data-pp]'), own = document.querySelector('[data-pp-own]');
    if (!pp || !own || !me || pp.dataset.pp !== me.username) return;
    own.innerHTML = `<span class="pill">This is you</span><button class="btn soft small" type="button" data-acct="nick">Edit name & username</button><a class="btn soft small" href="/profile/">Your profile</a>`;
    own.hidden = false;
  }

  // ---------- the profile page (/profile/) ----------
  const playtime = sec => { const m = Math.round((sec || 0) / 60), h = Math.floor(m / 60); return sec > 0 && sec < 60 ? '<1m' : h ? `${h}h ${String(m % 60).padStart(2, '0')}m` : `${m}m`; };
  const longDate = iso => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  async function renderProfile(el, signInReady) {
    if (!me) {
      const back = '/profile/';
      el.innerHTML = `<section class="card pf-out">
        <h1>Your profile</h1>
        <p class="muted">Playing as a guest, your progress is kept for this browser only. Sign in to keep it in your account, continue on any device and see it all here.</p>
        ${signInReady ? `<a class="signin big" href="/auth/google/start?return=${encodeURIComponent(back)}">${G}<span>Sign in with Google</span></a>` : ''}
      </section>`;
      return;
    }
    const r = (await api('GET', '/report')).body;
    if (!r || !r.player) return;
    const p = r.player, t = r.totals;
    const initial = esc(([...(p.displayName || p.name || '?').trim()][0] || '?').toUpperCase());
    el.innerHTML = `
      <section class="card pf-head">
        <span class="pf-avatar">${p.picture ? `<img src="${esc(p.picture)}" alt="" referrerpolicy="no-referrer">` : initial}</span>
        <div class="pf-who">
          <div class="pf-name"><h1>${esc(p.displayName)}</h1><button class="pf-edit" type="button" data-acct="nick" title="Edit name and username" aria-label="Edit name and username">✎</button></div>
          <p class="pf-handle">@${esc(p.username)} <a href="/@${esc(p.username)}">View your public page ›</a></p>
          <p class="muted">${esc([p.name, p.email].filter(Boolean).join(' · '))} <span class="pf-private">only you see this</span></p>
          <p class="pf-meta"><span>Member since ${esc(longDate(p.created_at))}</span><span>Signed in on ${r.devices} device${r.devices === 1 ? '' : 's'}</span>${r.lastSync ? `<span>Last synced ${esc(ago(r.lastSync))}</span>` : ''}</p>
        </div>
      </section>

      <div class="pf-kpis">
        <div class="pf-kpi"><small>Playtime</small><b>${playtime(t.seconds)}</b></div>
        <div class="pf-kpi"><small>Games played</small><b>${t.games}</b></div>
        <div class="pf-kpi"><small>Sessions</small><b>${t.sessions}</b></div>
        <div class="pf-kpi"><small>Saves in your account</small><b>${t.saves}</b></div>
      </div>

      <section class="card">
        <div class="pf-sec-head"><h2>Your games</h2></div>
        ${r.games.length ? `<div class="pf-grid">${r.games.map(g => {
          const earlier = r.backups.filter(b => b.scope === g.slug);
          const a = ncArt(g.slug, g.title);
          return `<article class="pf-gcard">
            <a class="pf-gart" href="/game/${g.slug}/" aria-label="${esc(g.title)}">${g.cover ? `<img src="${esc(g.cover)}" alt="" loading="lazy">` : `<span class="nocover nc-${a.n}"><span class="nc-title">${esc(g.title)}</span></span>`}</a>
            <div class="pf-gbody">
              <div class="pf-gtop"><h3><a href="/game/${g.slug}/">${esc(g.title)}</a></h3>${g.playable ? '' : '<span class="pill">Back soon</span>'}</div>
              ${g.save ? `<p class="pf-prog"><i></i><b>${esc(g.save.summary || 'Progress saved')}</b><small>${esc(ago(g.save.updatedAt))}</small></p>` : '<p class="pf-prog none">No progress yet</p>'}
              <dl class="pf-gstats">
                <div><dt>Played</dt><dd>${playtime(g.seconds)}</dd></div>
                <div><dt>Sessions</dt><dd>${g.sessions}</dd></div>
                <div><dt>Last</dt><dd>${g.lastPlayed ? esc(ago(new Date(g.lastPlayed).toISOString())) : '—'}</dd></div>
              </dl>
              ${earlier.length ? `<details class="pf-earlier"><summary>Earlier saves · ${earlier.length}</summary><ul>${earlier.map(b => `<li>
                  <span>${esc(b.summary || 'Saved progress')}<small>${esc(ago(b.saved_at))}</small></span>
                  <button class="btn soft small" type="button" data-restore="${b.id}" data-title="${esc(g.title)}" data-summary="${esc(b.summary || 'this save')}">Restore</button></li>`).join('')}</ul></details>` : ''}
              ${g.playable ? `<a class="btn green pf-gbtn" href="/play/${g.slug}/">${g.save ? 'Continue' : 'Play'}</a>` : ''}
            </div>
          </article>`;
        }).join('')}</div>` : `<div class="pf-empty">${GRID_IC}<b>No games played yet</b><span>Pick one on the <a href="/">home page</a>: your progress shows up here.</span></div>`}
      </section>

      <section class="card pf-ranks">
        <div class="pf-sec-head"><h2>Rankings</h2><a class="see-all" href="/rankings/">All rankings ›</a></div>
        <div class="pf-rk">
          <div class="pf-rk-places">
            ${p.rankBanned ? '<p class="notice">You’re hidden from the rankings by the site’s admin.</p>' : ''}
            ${r.hubRank || r.ranks.length ? `<ul class="pf-rlist">
              ${r.hubRank ? `<li><a href="/rankings/"><span class="rk-pos ${p.ranked && !p.rankBanned ? 'you' : ''}">#${r.hubRank.rank}</span><span><b>Champions</b><small>All games</small></span><span class="rk-score">${r.hubRank.points.toLocaleString('en-US')} pts</span></a></li>` : ''}
              ${r.ranks.map(x => `<li><a href="/rankings/${x.slug}/?board=${x.board}"><span class="rk-pos ${p.ranked && !p.rankBanned ? 'you' : ''}">#${x.rank}</span><span><b>${esc(x.title)}</b><small>${esc(r.games.find(g => g.slug === x.slug)?.title || x.slug)}</small></span><span class="rk-score">${esc(x.shown)}</span></a></li>`).join('')}
            </ul>${p.ranked ? '' : '<p class="fine">Rankings are off: these are the places you’d have.</p>'}`
            : `<div class="pf-empty">${TROPHY}<b>No places yet</b><span>Play a game: your best score puts you on its ranking.</span></div>`}
          </div>
          <form class="pf-rk-me" data-rname>
            <h3>How you appear</h3>
            <div class="pf-preview ${p.ranked ? '' : 'off'}">
              <span class="rk-av" data-pav style="--h:${nameHue(p.displayName)}">${esc([...p.displayName][0] || '?').toUpperCase()}</span>
              <b data-pname>${esc(p.displayName)}</b>
              <span class="pill" data-poff ${p.ranked ? 'hidden' : ''}>Hidden</span>
            </div>
            <p class="fine">Your name and @${esc(p.username)}, never your email. <button class="linkbtn" type="button" data-acct="nick">Edit</button></p>
            <label class="switch"><input type="checkbox" name="ranked" role="switch" ${p.ranked ? 'checked' : ''}><span class="sw" aria-hidden="true"></span><span>Show me on the rankings</span></label>
          </form>
        </div>
      </section>

      <section class="card pf-danger">
        <div><h2>Delete my account</h2><p class="muted">Erases your account and all its game progress, earlier saves included.</p></div>
        <button class="btn danger small" type="button" data-acct="delete">Delete my account</button>
      </section>`;
    // the rankings switch saves at once
    const form = el.querySelector('[data-rname]');
    form.onsubmit = e => e.preventDefault();
    form.ranked.onchange = async () => {
      form.querySelector('[data-poff]').hidden = form.ranked.checked;
      form.querySelector('.pf-preview').classList.toggle('off', !form.ranked.checked);
      const res = await api('PUT', '/profile', { ranked: form.ranked.checked });
      if (res.status !== 200) return toast(res.body.error || "That didn't work. Please try again.");
      toast(form.ranked.checked ? 'You’re on the rankings' : 'You’re hidden from the rankings');
      renderProfile(el, signInReady);
    };
    el.onclick = async e => {
      const b = e.target.closest('[data-restore]');
      if (!b) return;
      if (b.dataset.restore) {
        if (!await confirmBox(`Restore this ${b.dataset.title} save?`, `<b>${esc(b.dataset.summary)}</b> becomes your progress again, on every device. The progress you have now moves to Earlier saves, so you can switch back.`, 'Restore', { tone: 'green' })) return;
        const res = await api('POST', `/backups/${b.dataset.restore}/restore`);
        if (res.status !== 200) return toast(res.body.error || "That didn't work. Please try again.");
        toast('Save restored ✓');
        renderProfile(el, signInReady);
      }
    };
  }

  // ---------- start ----------
  async function start() {
    const q = new URLSearchParams(location.search), result = q.get('signin');
    const guestIds = (q.get('guest') || '').split(',').map(Number).filter(n => n > 0);
    const isNew = q.get('new') === '1';
    if (result) {
      q.delete('signin'); q.delete('guest'); q.delete('new');
      history.replaceState(null, '', location.pathname + (q.toString() ? '?' + q : '') + location.hash);
    }
    let r;
    try { r = await api('GET', '/me'); } catch { return; }
    me = r.body.player || null;
    render(r.body.signInReady);
    fillRanks(r.body.signInReady);
    setTimeout(() => sessionStorage.removeItem('hub.reloaded'), 4000);
    if (result === 'ok' && me && !isNew) toast(`Signed in as ${me.displayName}. Your progress is now saved to your account.`);
    else if (result === 'cancelled') toast('Sign-in cancelled. You can keep playing as a guest.');
    else if (result) toast("Sign-in didn't work. Please try again.");
    const profile = document.querySelector('[data-profile]');
    if (!me) { if (profile) renderProfile(profile, r.body.signInReady); return; }
    await syncAll();
    if (profile) renderProfile(profile, r.body.signInReady);
    ownPage();
    if (result === 'ok' && guestIds.length) await guestPick(guestIds);
    if (result === 'ok' && isNew) editProfile({ welcome: true });
    // keep it in sync while signed in
    setInterval(() => pushChanges(), 8000);
    addEventListener('storage', () => { clearTimeout(start._t); start._t = setTimeout(() => pushChanges(), 1500); }); // another tab changed favourites
    addEventListener('pagehide', () => pushChanges({ keepalive: true }));
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') pushChanges({ keepalive: true }); });
  }
  start();
})();
