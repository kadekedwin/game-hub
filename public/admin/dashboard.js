// The admin's Dashboard and Players views. Charts are plain HTML/CSS bars:
// one measure per chart (never two scales on one axis), one hue (the hub's
// green), thin bars with rounded tops on a shared baseline, a hover tooltip
// on every day, and the exact numbers in the tiles and lists beside them.
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = n => (n ?? 0).toLocaleString('en-US');
const dayLabel = d => new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const bytes = b => (b >= 1073741824 ? `${(b / 1073741824).toFixed(1)} GB` : b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.round((b || 0) / 1024)} KB`);
const ago = iso => {
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (!(s >= 0)) return '';
  if (s < 90) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  const d = Math.round(s / 86400);
  return d === 1 ? 'yesterday' : d < 31 ? `${d} days ago` : dayLabel(iso.slice(0, 10));
};
// a round top value for the axis: 1, 2, 5, 10, 20, 50…
const niceMax = v => { if (v <= 4) return 4; const p = 10 ** Math.floor(Math.log10(v)); return [1, 2, 2.5, 5, 10].map(m => m * p).find(m => m >= v); };

function delta(now, before) {
  if (!before && !now) return '<span class="dl flat">same as yesterday</span>';
  if (!before) return '<span class="dl up">▲ new today</span>';
  const pct = Math.round((now - before) / before * 100);
  if (pct === 0) return '<span class="dl flat">same as yesterday</span>';
  return `<span class="dl ${pct > 0 ? 'up' : 'down'}">${pct > 0 ? '▲' : '▼'} ${Math.abs(pct)}% vs yesterday</span>`;
}

// one measure per day as bars
function barChart(series, key, { unit, unitOne }) {
  const max = niceMax(Math.max(...series.map(d => d[key])));
  const total = series.reduce((n, d) => n + d[key], 0);
  const label = (d, v) => `${dayLabel(d.day)} · ${num(v)} ${v === 1 ? unitOne : unit}`;
  const mid = Math.floor(series.length / 2);
  return `<div class="chart" role="img" aria-label="${esc(unit)} per day, ${series.length} days, ${num(total)} in total">
    <div class="ch-plot">
      <div class="ch-grid"><span data-v="${num(max)}"></span><span data-v="${num(max / 2)}"></span><span data-v="0"></span></div>
      <div class="ch-bars" style="--n:${series.length}">${series.map(d => `<div class="ch-col" data-tip="${esc(label(d, d[key]))}"><i style="height:${d[key] / max * 100}%"></i></div>`).join('')}</div>
    </div>
    <div class="ch-x"><span>${dayLabel(series[0].day)}</span><span>${dayLabel(series[mid].day)}</span><span>${dayLabel(series.at(-1).day)}</span></div>
  </div>`;
}

export async function renderDashboard(el, api, state) {
  el.innerHTML = el.innerHTML || '<div class="card"><p class="muted">Loading the dashboard…</p></div>';
  const s = await api('GET', `/stats?days=${state.days}`);
  const t = s.totals, a = s.accounts, g = s.games;
  const maxPlays = Math.max(1, ...s.topGames.map(x => x.plays));
  const empty = !t.views && !a.total;
  el.innerHTML = `
    <div class="dash-head">
      <div><h1>Dashboard</h1><p class="muted">Visits are counted anonymously (no cookies, no IP addresses kept). Your own visits while logged in here aren't counted.</p></div>
      <div class="chips" role="group" aria-label="Time range">${[7, 30, 90].map(d => `<button type="button" class="chip ${d === state.days ? 'on' : ''}" data-days="${d}">${d} days</button>`).join('')}</div>
    </div>

    <div class="kpis">
      <div class="kpi"><small>Visitors today</small><b>${num(t.visitorsToday)}</b>${delta(t.visitorsToday, t.visitorsYesterday)}</div>
      <div class="kpi"><small>Plays today</small><b>${num(t.playsToday)}</b>${delta(t.playsToday, t.playsYesterday)}</div>
      <div class="kpi"><small>Page views today</small><b>${num(t.viewsToday)}</b><span class="dl flat">${num(t.views)} in ${s.days} days</span></div>
      <div class="kpi"><small>Players</small><b>${num(a.total)}</b><span class="dl ${a.week ? 'up' : 'flat'}">${a.week ? `▲ ${num(a.week)} new this week` : 'none new this week'}</span></div>
      <div class="kpi"><small>Games live</small><b>${num(g.published)}</b><span class="dl flat">${[g.maintenance && `${g.maintenance} back soon`, g.draft && `${g.draft} draft${g.draft > 1 ? 's' : ''}`, g.hidden && `${g.hidden} hidden`].filter(Boolean).join(' · ') || `${num(g.total)} in total`}</span></div>
      <div class="kpi"><small>Storage used</small><b>${bytes(g.bytes)}</b><span class="dl flat">${num(g.builds)} build${g.builds === 1 ? '' : 's'} · 10 GB free</span></div>
    </div>

    ${empty ? '<div class="card dash-empty"><b>No visits counted yet.</b> <span class="muted">Numbers appear here as soon as people open the hub. (Visits from this browser while you\'re logged in to the admin don\'t count.)</span></div>' : ''}

    <div class="dash-grid">
      <section class="card ch-card"><div class="ch-head"><h2>Visitors per day</h2><span class="muted">${num(t.visitors)} visits in ${s.days} days</span></div>${barChart(s.series, 'visitors', { unit: 'visitors', unitOne: 'visitor' })}</section>
      <section class="card ch-card"><div class="ch-head"><h2>Plays per day</h2><span class="muted">${num(t.plays)} plays in ${s.days} days</span></div>${barChart(s.series, 'plays', { unit: 'plays', unitOne: 'play' })}</section>
    </div>

    <div class="dash-grid">
      <section class="card">
        <div class="ch-head"><h2>Top games</h2><span class="muted">last ${s.days} days</span></div>
        ${s.topGames.length ? `<div class="tops">${s.topGames.map(x => `
          <div class="top" title="${esc(x.title)}: ${num(x.plays)} plays, ${num(x.pages)} page views">
            <span class="tt">${esc(x.title)}</span>
            <span class="tb"><i style="width:${x.plays / maxPlays * 100}%"></i></span>
            <span class="tv"><b>${num(x.plays)}</b> plays · ${num(x.pages)} views</span>
          </div>`).join('')}</div>` : '<p class="muted">No plays yet in this period.</p>'}
      </section>
      <section class="card ch-card">
        <div class="ch-head"><h2>New players per day</h2><span class="muted">${num(t.signups)} in ${s.days} days · ${num(a.active || 0)} signed in this week</span></div>
        ${barChart(s.series, 'signups', { unit: 'new players', unitOne: 'new player' })}
        <p class="note">Game progress: ${num(s.saves.players)} account${s.saves.players === 1 ? '' : 's'} and ${num(s.saves.guests)} guest${s.saves.guests === 1 ? '' : 's'} · ${num(s.saves.saves)} save${s.saves.saves === 1 ? '' : 's'} on the server${s.saves.refused ? ` · <b>${num(s.saves.refused)} refused</b> by the game rules in ${s.days} days` : ''}</p>
        ${s.refusals.length ? `<details class="refused"><summary>Refused saves</summary><ul>${s.refusals.map(r => `<li><span>${esc(r.title)}: ${esc(r.reason)}</span><b>${num(r.n)}</b></li>`).join('')}</ul><p class="note">A few are cheating attempts. Many for one reason in a game that's played normally? Its rules are too strict: loosen them in its <code>hub-save.json</code>.</p></details>` : ''}
      </section>
    </div>

    <section class="card">
      <div class="ch-head"><h2>Recent activity</h2><a class="linkbtn" href="#players">All players →</a></div>
      ${s.recent.length ? `<ul class="feed">${s.recent.map(r => `<li><span class="fd ${r.type}">${r.type === 'player' ? '👤' : '📦'}</span><span>${esc(r.text)}</span><small>${esc(ago(r.at))}</small></li>`).join('')}</ul>` : '<p class="muted">Nothing yet: new players and uploaded builds show up here.</p>'}
    </section>`;
  el.querySelector('.chips').addEventListener('click', e => {
    const b = e.target.closest('[data-days]');
    if (b) { state.days = +b.dataset.days; renderDashboard(el, api, state); }
  });
}

export async function renderPlayers(el, api) {
  if (!el.innerHTML) el.innerHTML = '<div class="card"><p class="muted">Loading players…</p></div>';
  const players = await api('GET', '/players');
  const row = p => `<tr data-q="${esc(`${p.name || ''} ${p.email || ''} ${p.username || ''}`.toLowerCase())}" data-player="${esc(p.id)}" tabindex="0" title="Open ${esc(p.name || p.email || 'this player')}'s report">
      <td><span class="pl">${p.picture ? `<img src="${esc(p.picture)}" alt="" referrerpolicy="no-referrer">` : `<span>${esc((p.name || p.email || '?')[0].toUpperCase())}</span>`}<b>${esc(p.name || '—')}</b></span></td>
      <td class="muted">${esc(p.email || '')}${p.username ? `<br><small>@${esc(p.username)}</small>` : ''}</td>
      <td>${esc(dayLabel(p.created_at.slice(0, 10)))}</td>
      <td>${esc(ago(p.last_login))}</td>
      <td>${p.games ? `${num(p.games)} game${p.games === 1 ? '' : 's'}` : '<span class="muted">—</span>'}${p.last_sync ? `<small class="muted"> · ${esc(ago(p.last_sync))}</small>` : ''}</td>
    </tr>`;
  el.innerHTML = `<section class="card">
    <div class="card-head">
      <div><h2>Players</h2><p class="muted">${players.length ? `${num(players.length)} signed up with Google` : 'Nobody has signed in yet'}</p></div>
      ${players.length ? '<label class="search sm"><input type="search" placeholder="Search name or email" data-psearch aria-label="Search players"></label>' : ''}
    </div>
    ${players.length ? `<div class="ptable-wrap"><table class="ptable">
      <thead><tr><th>Player</th><th>Email</th><th>Joined</th><th>Last sign-in</th><th>Saves synced</th></tr></thead>
      <tbody>${players.map(row).join('')}</tbody></table></div>
      <p class="note none" hidden>No players match.</p>`
    : '<div class="aempty"><h3>No players yet</h3><p>Players show up here after their first “Sign in with Google” on the hub. Guests don\'t: they show up once they sign in.</p></div>'}
  </section>`;
  // a player's report
  const open = async (id, r) => {
    r = r || await api('GET', `/players/${encodeURIComponent(id)}`);
    document.querySelector('dialog.preport')?.remove();
    const d = document.createElement('dialog');
    d.className = 'sheet preport';
    const p = r.player, t = r.totals;
    const pt = sec => { const m = Math.round((sec || 0) / 60), h = Math.floor(m / 60); return sec > 0 && sec < 60 ? '<1m' : h ? `${h}h ${String(m % 60).padStart(2, '0')}m` : `${m}m`; };
    d.innerHTML = `<form method="dialog">
      <div class="dlg-head"><h2>${esc(p.name || p.email || 'Player')}</h2><button class="x" value="close" aria-label="Close">✕</button></div>
      <div class="dlg-body">
        <p class="pr-meta">${esc(p.email || '')} · joined ${esc(dayLabel(p.created_at.slice(0, 10)))} · last sign-in ${esc(ago(p.last_login))} · ${r.devices} device${r.devices === 1 ? '' : 's'} signed in${r.lastSync ? ` · last sync ${esc(ago(r.lastSync))}` : ''}</p>
        <div class="kpis pr-kpis">
          <div class="kpi"><small>Playtime</small><b>${pt(t.seconds)}</b></div>
          <div class="kpi"><small>Games played</small><b>${t.games}</b></div>
          <div class="kpi"><small>Sessions</small><b>${t.sessions}</b></div>
          <div class="kpi"><small>Saves</small><b>${t.saves}</b></div>
          <div class="kpi"><small>Favourites</small><b>${t.favourites}</b></div>
          <div class="kpi"><small>Backups</small><b>${r.backups.length}</b></div>
        </div>
        <h3 class="pr-h">Games</h3>
        ${r.games.length ? `<table class="ptable"><thead><tr><th>Game</th><th>Playtime</th><th>Sessions</th><th>Last played</th><th>Save in account</th></tr></thead><tbody>${r.games.map(g => `<tr>
            <td><b>${esc(g.title)}</b></td><td>${pt(g.seconds)}</td><td>${g.sessions}</td>
            <td>${g.lastPlayed ? esc(ago(new Date(g.lastPlayed).toISOString())) : '<span class="muted">—</span>'}</td>
            <td>${g.save ? `${esc(g.save.summary || 'saved')} <small class="muted">· ${esc(ago(g.save.updatedAt))}</small>` : '<span class="muted">—</span>'}</td></tr>`).join('')}</tbody></table>`
          : '<p class="note">No games played yet.</p>'}
        <h3 class="pr-h">Rankings</h3>
        <div class="pr-rank">
          <p>Shown as <b>${esc(p.displayName)}</b>${p.nickname ? ' (a name they picked)' : ''} · <a href="/@${esc(p.username)}" target="_blank" rel="noopener">@${esc(p.username)} ↗</a> · ${p.rankBanned ? '<span class="pill warn">Hidden by you</span>' : p.ranked ? '<span class="pill published">On the rankings</span>' : '<span class="pill">Turned off by the player</span>'}</p>
          ${r.ranks.length ? `<p class="note">${r.hubRank ? `Hub #${r.hubRank.rank} (${r.hubRank.points} pts) · ` : ''}${r.ranks.map(x => `${esc(x.title)} in ${esc(r.games.find(g => g.slug === x.slug)?.title || x.slug)}: #${x.rank}, ${esc(x.shown)}`).join(' · ')}</p>` : '<p class="note">No scores yet.</p>'}
          <div class="pr-acts">
            <button class="btn small ${p.rankBanned ? 'green' : 'soft2'}" type="button" data-rk="${p.rankBanned ? 'show' : 'hide'}">${p.rankBanned ? 'Show on rankings again' : 'Hide from rankings'}</button>
            ${p.nickname ? '<button class="btn small soft2" type="button" data-rk="name">Reset their name</button>' : ''}
            <button class="btn small soft2" type="button" data-rk="username" title="Gives them a new random username, which they can change at once">New random username</button>
          </div>
          <p class="note">Hide a cheater, or reset an offensive name or username. Their progress isn't touched.</p>
        </div>
        ${r.backups.length ? `<h3 class="pr-h">Save backups</h3><ul class="feed">${r.backups.slice(0, 10).map(b => `<li><span class="fd">🗂</span><span>${esc(b.title)} · ${esc(b.summary || 'saved progress')}</span><small>${esc(ago(b.saved_at))}</small></li>`).join('')}</ul>` : ''}
      </div>
    </form>`;
    document.body.appendChild(d);
    d.addEventListener('close', () => d.remove());
    d.addEventListener('click', async e => {
      const b = e.target.closest('[data-rk]');
      if (!b) return;
      b.disabled = true;
      const body = b.dataset.rk === 'name' ? { resetName: true } : b.dataset.rk === 'username' ? { resetUsername: true } : { rankBanned: b.dataset.rk === 'hide' };
      open(id, await api('POST', `/players/${encodeURIComponent(id)}`, body));
    });
    d.showModal();
  };
  el.querySelector('tbody')?.addEventListener('click', e => { const tr = e.target.closest('[data-player]'); if (tr) open(tr.dataset.player); });
  el.querySelector('tbody')?.addEventListener('keydown', e => { const tr = e.target.closest('[data-player]'); if (tr && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); open(tr.dataset.player); } });
  el.querySelector('[data-psearch]')?.addEventListener('input', e => {
    const q = e.target.value.trim().toLowerCase();
    let shown = 0;
    for (const tr of el.querySelectorAll('tbody tr')) { const ok = !q || tr.dataset.q.includes(q); tr.hidden = !ok; if (ok) shown++; }
    el.querySelector('.none').hidden = shown > 0;
  });
}
