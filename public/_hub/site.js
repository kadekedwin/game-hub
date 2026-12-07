// Everything personal lives in this browser's localStorage — there are no
// accounts and nothing is sent anywhere:
//   hub.favs   favourite game slugs
//   hub.stats  { total, sessions, games: { slug: { sec, sessions, first, last } } }
(() => {
  const K = { favs: 'hub.favs', stats: 'hub.stats' };
  const load = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v ?? d; } catch { return d; } };
  const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } };
  const $$ = s => [...document.querySelectorAll(s)];

  let stats = load(K.stats, null);
  if (!stats || typeof stats !== 'object' || !stats.games) stats = { total: 0, sessions: 0, games: {} };
  // older versions kept other keys; tidy them away
  try { localStorage.removeItem('hub.recent'); localStorage.removeItem('hub.name'); } catch { /* ignore */ }
  const favs = new Set(load(K.favs, []));

  const fmtTime = sec => {
    if (sec > 0 && sec < 60) return '<1m';
    const m = Math.floor(sec / 60), h = Math.floor(m / 60);
    return h ? `${h}h ${String(m % 60).padStart(2, '0')}m` : `${m}m`;
  };
  const ago = t => {
    const s = (Date.now() - t) / 1000;
    if (s < 60) return 'now';
    if (s < 3600) return `${Math.floor(s / 60)}m ago`;
    if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
    const d = Math.floor(s / 86400);
    return d === 1 ? '1 day ago' : `${d} days ago`;
  };
  const day = t => {
    const d = new Date(t), today = new Date();
    const y = new Date(); y.setDate(today.getDate() - 1);
    if (d.toDateString() === today.toDateString()) return 'today';
    if (d.toDateString() === y.toDateString()) return 'yesterday';
    return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  };

  // ---------- play page: count sessions and playtime ----------
  if (window.__GAME__) {
    const { slug } = window.__GAME__;
    const g = stats.games[slug] || (stats.games[slug] = { sec: 0, sessions: 0, first: Date.now(), last: 0 });
    if (!g.first) g.first = Date.now();
    g.sessions++; g.last = Date.now(); stats.sessions++;
    save(K.stats, stats);
    // only time while the tab is visible counts; re-read first, because a
    // signed-in player's account sync may have updated it in the meantime
    setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      const st = load(K.stats, null);
      const fresh = st && st.games ? st : stats;
      const gg = fresh.games[slug] || (fresh.games[slug] = { sec: 0, sessions: 1, first: Date.now(), last: 0 });
      gg.sec += 5; fresh.total = (fresh.total || 0) + 5; gg.last = Date.now();
      save(K.stats, fresh);
    }, 5000);
    const frame = document.getElementById('game');
    if (frame) {
      frame.addEventListener('load', () => frame.focus());
      document.addEventListener('click', e => {
        const b = e.target.closest('[data-act]');
        if (!b) return;
        if (b.dataset.act === 'reload') frame.contentWindow.location.reload();
        if (b.dataset.act === 'full') (frame.requestFullscreen || frame.webkitRequestFullscreen)?.call(frame);
        frame.focus();
      });
    }
    return;
  }

  // phones: the sidebar slides in from the menu button
  document.addEventListener('click', e => {
    if (!e.target.closest('[data-menu]')) return;
    const open = document.body.classList.toggle('side-open');
    $$('.tb-menu').forEach(b => b.setAttribute('aria-expanded', String(open)));
  });
  addEventListener('keydown', e => { if (e.key === 'Escape') { document.body.classList.toggle('side-open', false); genres(false); } });
  // the Genres icon in the rail opens the list beside it
  const genres = open => {
    const b = document.querySelector('[data-genres]');
    if (!b) return;
    b.setAttribute('aria-expanded', String(open));
    document.body.classList.toggle('genres-open', open);
  };
  document.addEventListener('click', e => {
    if (e.target.closest('[data-genres]')) return genres(!document.body.classList.contains('genres-open'));
    if (!e.target.closest('.genre-pop')) genres(false);
  });

  const dataEl = document.getElementById('catalog');
  const catalog = dataEl ? JSON.parse(dataEl.textContent) : [];
  const bySlug = new Map(catalog.map(g => [g.slug, g]));
  const isAll = !!document.getElementById('all'); // Home or a genre page: the search filters right here

  // ---------- favourites ----------
  function paintFavButtons() {
    $$('[data-fav]').forEach(b => {
      const on = favs.has(b.dataset.fav);
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on);
      const title = bySlug.get(b.dataset.fav)?.title || 'this game';
      b.setAttribute('aria-label', on ? `Remove ${title} from favourites` : `Add ${title} to favourites`);
    });
  }
  const setHTML = (el, html) => { if (el.dataset.html !== html) { el.innerHTML = html; el.dataset.html = html; } };

  // ---------- favourites / recently played pages ----------
  function paintLists() {
    const grid = document.querySelector('[data-list]');
    if (!grid) return;
    const slugs = grid.dataset.list === 'favourites'
      ? [...favs].filter(s => bySlug.has(s))
      : Object.entries(stats.games).filter(([s, v]) => bySlug.has(s) && v.sessions).sort((a, b) => b[1].last - a[1].last).map(([s]) => s);
    setHTML(grid, slugs.map(s => bySlug.get(s).card).join(''));
    grid.hidden = !slugs.length;
    document.querySelector('[data-list-empty]').hidden = !!slugs.length;
    paintFavButtons();
  }

  // ---------- game page: "Your play" ----------
  const mine = document.querySelector('[data-mine]');
  if (mine) {
    const g = stats.games[mine.dataset.mine];
    const set = (k, v) => { const el = mine.querySelector(`[data-m="${k}"]`); if (el) el.textContent = v; };
    if (g && g.sessions) {
      set('time', fmtTime(g.sec));
      set('sessions', g.sessions);
      set('since', g.first ? `since ${new Date(g.first).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}` : 'so far');
      set('last', ago(g.last));
      set('lastday', day(g.last));
      $$(`[data-play="${mine.dataset.mine}"] span`).forEach(s => { if (!s.textContent.includes('↗')) s.textContent = 'Continue playing'; });
    }
  }

  // ---------- clicks ----------
  document.addEventListener('click', e => {
    const f = e.target.closest('[data-fav]');
    if (f) {
      e.preventDefault();
      const s = f.dataset.fav;
      favs.has(s) ? favs.delete(s) : favs.add(s);
      save(K.favs, [...favs]);
      paintFavButtons();
      paintLists();
      return;
    }
    if (e.target.closest('[data-surprise]')) {
      const pool = catalog.filter(g => g.play);
      if (!pool.length) return;
      const g = pool[Math.floor(Math.random() * pool.length)];
      if (g.external) window.open(g.play, '_blank', 'noopener'); else location.href = g.play;
    }
  });

  // ---------- search + genre filter (home) ----------
  const all = document.getElementById('all');
  const search = document.getElementById('q');
  const params = new URLSearchParams(location.search);
  let genre = params.get('genre') || '';
  function filter() {
    if (!all) return;
    const q = (search?.value || '').trim().toLowerCase();
    let shown = 0;
    for (const c of all.querySelectorAll('.gcard[data-slug]')) {
      const ok = (!genre || c.dataset.genres.split('|').includes(genre)) && (!q || c.dataset.text.includes(q));
      c.hidden = !ok;
      if (ok) shown++;
    }
    const soon = all.querySelector('.soon');
    if (soon) soon.hidden = !!(q || genre);
    document.querySelector('[data-none]').hidden = shown > 0;
    document.body.classList.toggle('searching', !!(q || genre));
    $$('.chip').forEach(x => x.classList.toggle('on', x.dataset.genre === genre));
  }
  // the search box lives in the top bar on every page; it filters the games
  // right here on Home and genre pages, and takes you Home from anywhere else
  if (isAll && search) {
    if (params.get('q')) search.value = params.get('q');
    if (params.get('q') || genre) filter();
    search.addEventListener('input', filter);
    search.form.addEventListener('submit', e => { e.preventDefault(); filter(); });
  }
  document.querySelector('.chips')?.addEventListener('click', e => {
    const b = e.target.closest('.chip');
    if (!b) return;
    genre = b.dataset.genre;
    filter();
  });

  // ---------- screenshot popup (game page) ----------
  const gallery = document.querySelector('[data-gallery]');
  if (gallery) {
    const links = [...gallery.querySelectorAll('a[data-shot]')];
    const box = document.createElement('dialog');
    box.className = 'lightbox';
    box.innerHTML = `<figure><img alt=""><figcaption></figcaption></figure>
      <button class="lb-close" type="button" aria-label="Close">✕</button>
      ${links.length > 1 ? '<button class="lb-prev" type="button" aria-label="Previous">‹</button><button class="lb-next" type="button" aria-label="Next">›</button>' : ''}`;
    document.body.appendChild(box);
    const img = box.querySelector('img'), cap = box.querySelector('figcaption');
    let at = 0;
    const show = i => {
      at = (i + links.length) % links.length;
      img.src = links[at].href;
      img.alt = links[at].querySelector('img').alt;
      cap.textContent = links.length > 1 ? `${at + 1} / ${links.length}` : '';
    };
    gallery.addEventListener('click', e => {
      const a = e.target.closest('a[data-shot]');
      if (!a) return;
      e.preventDefault();
      show(+a.dataset.shot);
      box.showModal();
    });
    box.addEventListener('click', e => {
      if (e.target.closest('.lb-prev')) return show(at - 1);
      if (e.target.closest('.lb-next')) return show(at + 1);
      if (e.target.closest('.lb-close') || e.target === box || e.target.tagName === 'FIGURE') box.close();
    });
    box.addEventListener('keydown', e => {
      if (e.key === 'ArrowLeft') show(at - 1);
      if (e.key === 'ArrowRight') show(at + 1);
    });
    let sx = null;
    box.addEventListener('touchstart', e => { sx = e.touches[0].clientX; }, { passive: true });
    box.addEventListener('touchend', e => {
      if (sx == null) return;
      const dx = e.changedTouches[0].clientX - sx;
      if (Math.abs(dx) > 50 && links.length > 1) show(at + (dx < 0 ? 1 : -1));
      sx = null;
    });
  }

  paintFavButtons();
  paintLists();
})();
