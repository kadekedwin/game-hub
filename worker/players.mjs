// Player accounts: "Sign in with Google", sessions, and synced saves.
//
// Sign-in is Google's standard OAuth code flow with a `state` value and PKCE,
// so a sign-in can't be started or finished by another site. The ID token is
// fetched directly from Google's token endpoint over HTTPS, and its audience,
// issuer and expiry are checked before it's trusted.
//
// Game progress lives on the server for every player, guests included: a
// guest is a player row without a Google account, behind the same cookie.
// Saves come in through /api/player/game/<slug> and are checked against the
// game's own rules (worker/rules.mjs) before they're kept.
//
// The 'hub' scope (favourites, playtime) stays in the browser and is copied
// to signed-in accounts: every change bumps `rev`, an upload says which rev it
// was based on, and two devices are merged rather than overwritten.
import { validSlug } from '../src/shared.mjs';
import { getGame } from './data.mjs';
import { loggedIn } from './auth.mjs';
import { checkSave, summaryOf, loadRules } from './rules.mjs';
import { scoreStatements, moveScores, playerRanks, hubRanking, displayName, cleanNickname } from './rankings.mjs';
import { assignUsername, changeUsername, checkUsername, nextChange } from './usernames.mjs';
import { loadGames } from './data.mjs';
import { isListed } from '../src/shared.mjs';

const SESSION_COOKIE = 'hub_player';
const OAUTH_COOKIE = 'hub_oauth';
const SESSION_S = 180 * 24 * 3600;    // signed in; renewed while used
const GUEST_S = 400 * 24 * 3600;      // a guest's progress (the longest a browser keeps a cookie)
const MAX_SAVE = 100 * 1024;           // per scope

const enc = new TextEncoder();
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
const b64url = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const random = n => b64url(crypto.getRandomValues(new Uint8Array(n)));
const sha256 = async s => hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));
const now = () => new Date().toISOString();
const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers } });
const err = (message, status = 400) => json({ error: message }, status);
const cookieOf = (req, name) => (req.headers.get('cookie') || '').match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`))?.[1] || null;
// a local, plain-http test server can't keep "Secure" cookies everywhere
const secure = req => (new URL(req.url).protocol === 'https:' ? '; Secure' : '');
const redirect = (to, cookies = []) => {
  const h = new Headers({ location: to, 'cache-control': 'no-store' });
  for (const c of cookies) h.append('set-cookie', c);
  return new Response(null, { status: 302, headers: h });
};
// only go back to a page on this site
const safeReturn = r => (typeof r === 'string' && /^\/(?!\/)[^\s\\]*$/.test(r) ? r : '/');

// ---------- who is signed in ----------
// the player behind this browser's cookie: an account or a guest
export async function currentPlayer(req, env) {
  const token = cookieOf(req, SESSION_COOKIE);
  if (!token || !/^[A-Za-z0-9_-]{30,}$/.test(token)) return null;
  const hash = await sha256(token);
  const row = await env.DB.prepare(`SELECT p.id, p.email, p.name, p.picture, p.nickname, p.username, p.username_changed_at, p.guest, p.first_seen, p.created_at, p.ranked, p.rank_banned, s.expires_at FROM player_sessions s JOIN players p ON p.id = s.player_id WHERE s.token_hash = ?`)
    .bind(hash).first();
  if (!row || row.expires_at < Date.now()) return null;
  // an account from before usernames: it gets one now
  if (!row.guest && !row.username) row.username = await assignUsername(env, row.id);
  return { id: row.id, email: row.email, name: row.name, picture: row.picture, nickname: row.nickname, username: row.username, usernameChangedAt: row.username_changed_at, guest: !!row.guest, startedAt: row.first_seen || row.created_at, shown: !row.guest && !!row.ranked && !row.rank_banned, banned: !!row.rank_banned, token, hash, expires: row.expires_at };
}
// what the pages may know: only accounts (a guest shows "Sign in")
// for this player's own pages only (their email never goes on a page others see)
const publicPlayer = p => (p && !p.guest ? { id: p.id, email: p.email, name: p.name, picture: p.picture, nickname: p.nickname || '',
  username: p.username, usernameNext: nextChange(p.usernameChangedAt),
  displayName: displayName(p), defaultName: displayName({ ...p, nickname: null }) } : null);
const cookie = (req, token, seconds) => `${SESSION_COOKIE}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${seconds}${secure(req)}`;
// renew a session once half of it has passed, so active players stay signed in
async function renew(req, env, p) {
  if (!p) return null;
  const life = p.guest ? GUEST_S : SESSION_S;
  if (p.expires - Date.now() > life * 500) return null;
  await env.DB.prepare('UPDATE player_sessions SET expires_at = ? WHERE token_hash = ?').bind(Date.now() + life * 1000, p.hash).run();
  return cookie(req, p.token, life);
}
// a new guest for this browser
async function newGuest(req, env) {
  const id = random(16), token = random(32), t = now();
  await env.DB.batch([
    env.DB.prepare('INSERT INTO players (id, google_sub, guest, first_seen, created_at, last_login) VALUES (?, ?, 1, ?, ?, ?)').bind(id, 'guest:' + id, t, t, t),
    env.DB.prepare('INSERT INTO player_sessions (token_hash, player_id, created_at, expires_at) VALUES (?, ?, ?, ?)').bind(await sha256(token), id, t, Date.now() + GUEST_S * 1000),
  ]);
  if (Math.random() < 0.05) await forgetOldGuests(env);
  return { player: { id, guest: true, startedAt: t }, setCookie: cookie(req, token, GUEST_S) };
}
// guests who never saved anything (after 2 days), or haven't played for 400 days
async function forgetOldGuests(env) {
  const day = n => new Date(Date.now() - n * 864e5).toISOString();
  const who = `SELECT id FROM players WHERE guest = 1 AND ((last_login < '${day(400)}') OR (created_at < '${day(2)}' AND id NOT IN (SELECT player_id FROM saves)))`;
  await env.DB.batch(['saves', 'save_backups', 'player_sessions', 'scores'].map(t => env.DB.prepare(`DELETE FROM ${t} WHERE player_id IN (${who})`))
    .concat(env.DB.prepare(`DELETE FROM players WHERE id IN (${who})`)));
}

// ---------- /auth/google/… ----------
export async function handleAuth(req, env, parts) {
  const u = new URL(req.url);
  const redirectUri = `${u.origin}/auth/google/callback`;

  // the move to a new domain: the old address forwards each visitor here with the
  // session token it had (/auth/move?t=…&to=/path). A valid one becomes a fresh
  // session on this domain for the same player (guests keep their progress) and
  // the old token is deleted, so the address it travelled in can't be used again.
  if (parts[1] === 'move' && req.method === 'GET') {
    const to = safeReturn(u.searchParams.get('to'));
    const t = u.searchParams.get('t') || '';
    if (!/^[A-Za-z0-9_-]{30,}$/.test(t)) return redirect(to);
    const oldHash = await sha256(t);
    const row = await env.DB.prepare('SELECT s.player_id, s.expires_at, p.guest FROM player_sessions s JOIN players p ON p.id = s.player_id WHERE s.token_hash = ?').bind(oldHash).first();
    if (!row || row.expires_at < Date.now()) return redirect(to);
    const token = random(32), life = row.guest ? GUEST_S : SESSION_S;
    await env.DB.batch([
      env.DB.prepare('DELETE FROM player_sessions WHERE token_hash = ?').bind(oldHash),
      env.DB.prepare('INSERT INTO player_sessions (token_hash, player_id, created_at, expires_at) VALUES (?, ?, ?, ?)').bind(await sha256(token), row.player_id, now(), Date.now() + life * 1000),
    ]);
    return redirect(to, [cookie(req, token, life)]);
  }

  if (parts[1] === 'google' && parts[2] === 'start' && req.method === 'GET') {
    if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) return new Response('Google sign-in isn\'t set up on this server yet.', { status: 503 });
    const state = random(24), verifier = random(48);
    const challenge = b64url(await crypto.subtle.digest('SHA-256', enc.encode(verifier)));
    const back = safeReturn(u.searchParams.get('return'));
    const google = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    google.search = new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID, redirect_uri: redirectUri, response_type: 'code', scope: 'openid email profile',
      state, code_challenge: challenge, code_challenge_method: 'S256', prompt: 'select_account',
    });
    // remembered for 10 minutes, just for this sign-in
    const c = `${OAUTH_COOKIE}=${state}.${verifier}.${encodeURIComponent(back)}; HttpOnly; SameSite=Lax; Path=/auth/; Max-Age=600${secure(req)}`;
    return redirect(google.toString(), [c]);
  }

  if (parts[1] === 'google' && parts[2] === 'callback' && req.method === 'GET') {
    // "<state>.<verifier>.<return path>" (the path may contain dots itself)
    const [state, verifier, ...rest] = (cookieOf(req, OAUTH_COOKIE) || '').split('.');
    const backEnc = rest.join('.');
    const clear = `${OAUTH_COOKIE}=; HttpOnly; SameSite=Lax; Path=/auth/; Max-Age=0${secure(req)}`;
    const back = safeReturn(decodeURIComponent(backEnc || '%2F'));
    const fail = why => redirect(`${back}${back.includes('?') ? '&' : '?'}signin=${encodeURIComponent(why)}`, [clear]);
    if (u.searchParams.get('error')) return fail('cancelled');
    if (!state || !verifier || u.searchParams.get('state') !== state) return fail('expired');

    const res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code: u.searchParams.get('code') || '', client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET,
        redirect_uri: redirectUri, grant_type: 'authorization_code', code_verifier: verifier,
      }),
    });
    if (!res.ok) { console.error('google token', res.status, (await res.text()).slice(0, 300)); return fail('failed'); }
    const { id_token } = await res.json();
    let claims;
    try { claims = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(id_token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0)))); }
    catch { return fail('failed'); }
    if (claims.aud !== env.GOOGLE_CLIENT_ID || !['accounts.google.com', 'https://accounts.google.com'].includes(claims.iss)
      || claims.exp * 1000 < Date.now() || !claims.sub || claims.email_verified === false) return fail('failed');

    const name = (claims.name || claims.given_name || '').slice(0, 80) || null;
    const was = await currentPlayer(req, env);
    const guest = was?.guest ? was : null;
    const row = await env.DB.prepare('SELECT id FROM players WHERE google_sub = ?').bind(claims.sub).first();
    let id, kept = [], fresh = false;
    if (row) {
      // an existing account: bring this browser's guest progress into it
      id = row.id;
      await env.DB.prepare('UPDATE players SET email = ?, name = ?, picture = ?, last_login = ? WHERE id = ?').bind(claims.email || null, name, claims.picture || null, now(), id).run();
      if (guest) kept = await mergeGuest(env, guest.id, id);
    } else if (guest) {
      // the guest becomes the account (its progress simply stays)
      id = guest.id;
      await env.DB.prepare('UPDATE players SET google_sub = ?, guest = 0, email = ?, name = ?, picture = ?, created_at = ?, last_login = ? WHERE id = ?')
        .bind(claims.sub, claims.email || null, name, claims.picture || null, now(), now(), id).run();
      fresh = true;
    } else {
      id = random(16);
      await env.DB.prepare('INSERT INTO players (id, google_sub, email, name, picture, first_seen, created_at, last_login) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .bind(id, claims.sub, claims.email || null, name, claims.picture || null, now(), now(), now()).run();
      fresh = true;
    }
    if (fresh) await assignUsername(env, id);
    // a fresh session (the guest one is gone)
    if (was) await env.DB.prepare('DELETE FROM player_sessions WHERE token_hash = ?').bind(was.hash).run();
    const token = random(32);
    await env.DB.prepare('INSERT INTO player_sessions (token_hash, player_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
      .bind(await sha256(token), id, now(), Date.now() + SESSION_S * 1000).run();
    const q = `signin=ok${fresh ? '&new=1' : ''}${kept.length ? '&guest=' + kept.join(',') : ''}`;
    return redirect(`${back}${back.includes('?') ? '&' : '?'}${q}`, [cookie(req, token, SESSION_S), clear]);
  }
  return new Response('Not found', { status: 404 });
}

// A guest signed in to an account that already exists. Each game save the
// guest had moves over; where the account has its own (different) save, the
// account's stays and the guest's becomes an earlier save the player can pick
// (their ids go back to the page, which asks). Then the guest is removed.
async function mergeGuest(env, guestId, id) {
  const { results: mine } = await env.DB.prepare("SELECT scope, data, summary, updated_at FROM saves WHERE player_id = ? AND scope != 'hub'").bind(guestId).all();
  const { results: theirs } = await env.DB.prepare("SELECT scope, data FROM saves WHERE player_id = ? AND scope != 'hub'").bind(id).all();
  const has = Object.fromEntries(theirs.map(x => [x.scope, x.data]));
  const kept = [];
  for (const s of mine) {
    if (!(s.scope in has)) {
      await env.DB.prepare('UPDATE saves SET player_id = ? WHERE player_id = ? AND scope = ?').bind(id, guestId, s.scope).run();
    } else if (has[s.scope] !== s.data) {
      const r = await env.DB.prepare('INSERT INTO save_backups (player_id, scope, data, summary, saved_at, reason) VALUES (?, ?, ?, ?, ?, ?) RETURNING id')
        .bind(id, s.scope, s.data, s.summary, s.updated_at, 'played as a guest').first();
      kept.push(r.id);
    }
  }
  await env.DB.prepare('UPDATE save_backups SET player_id = ? WHERE player_id = ?').bind(id, guestId).run();
  await env.DB.batch(moveScores(env, guestId, id));
  await env.DB.batch(['saves', 'player_sessions'].map(t => env.DB.prepare(`DELETE FROM ${t} WHERE player_id = ?`).bind(guestId))
    .concat(env.DB.prepare('DELETE FROM players WHERE id = ? AND guest = 1').bind(guestId)));
  return kept;
}

// ---------- a game's progress: /api/player/game/<slug> ----------
// Called by the game itself (its hub-save module). GET gives this player's
// save (and makes this browser a guest if it's new); PUT keeps a new one when
// the game's rules allow it.
const rulesFor = loadRules;
export async function saveRulesStatus(env, g) {
  if (!g?.hasBuild) return null;
  const r = await rulesFor(env, g);
  return !r ? { state: 'none' } : r.broken ? { state: 'broken', why: r.broken } : { state: 'ok', fields: Object.keys(r.fields) };
}
async function refuse(env, slug, reason) {
  await env.DB.prepare(`INSERT INTO save_refusals (day, slug, reason, n) VALUES (?, ?, ?, 1) ON CONFLICT(day, slug, reason) DO UPDATE SET n = n + 1`)
    .bind(now().slice(0, 10), slug, reason.slice(0, 80)).run();
  return err(`Progress not saved: ${reason}.`, 422);
}
async function gameSave(req, env, slug, player) {
  const g = validSlug(slug) ? await getGame(env, slug) : null;
  if (!g || !g.hasBuild || (g.status !== 'published' && !(await loggedIn(req, env)))) return err('Unknown game.', 404);
  const headers = {};
  if (!player) { const n = await newGuest(req, env); player = n.player; headers['set-cookie'] = n.setCookie; }
  else { const c = await renew(req, env, player); if (c) headers['set-cookie'] = c; }
  const cur = await env.DB.prepare('SELECT data, rev, updated_at FROM saves WHERE player_id = ? AND scope = ?').bind(player.id, slug).first();

  if (req.method === 'GET') return json({ data: cur ? JSON.parse(cur.data) : null, signedIn: !player.guest }, 200, headers);
  if (req.method !== 'PUT') return err('Not found', 404);

  const body = await req.json().catch(() => null);
  if (!body || typeof body.data !== 'object' || body.data === null || Array.isArray(body.data)) return err('Bad request.');
  const data = JSON.stringify(body.data);
  if (data.length > MAX_SAVE) return refuse(env, slug, 'save too big');
  const rules = await rulesFor(env, g);
  if (rules?.broken) return refuse(env, slug, "the game's save rules are broken");
  const why = checkSave(rules, body.data, cur ? { data: JSON.parse(cur.data), at: cur.updated_at } : null, { startedAt: player.startedAt, legacy: body.legacy === true });
  if (why) return refuse(env, slug, why);
  if (cur && cur.data === data) return json({ ok: true, rev: cur.rev }, 200, headers);
  const rev = (cur?.rev || 0) + 1;
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO saves (player_id, scope, data, summary, rev, updated_at, device) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(player_id, scope) DO UPDATE SET data = excluded.data, summary = excluded.summary, rev = excluded.rev, updated_at = excluded.updated_at, device = excluded.device`)
      .bind(player.id, slug, data, summaryOf(rules, body.data), rev, now(), body.legacy === true ? 'imported' : 'game'),
    env.DB.prepare('UPDATE players SET last_login = ? WHERE id = ? AND guest = 1').bind(now(), player.id),
    ...scoreStatements(env, player.id, slug, body.data, rules),
  ]);
  return json({ ok: true, rev }, 200, headers);
}

// ---------- /api/player/… ----------

export async function handlePlayerApi(req, env, parts) {
  // only the hub's own pages: the custom header can't be sent by a form or a
  // link on another site, and other origins are refused
  const origin = req.headers.get('origin');
  if (req.headers.get('x-hub-player') !== '1' || (origin && origin !== new URL(req.url).origin)) return err('Forbidden', 403);
  const [, , what, scope, action] = parts;
  const m = req.method;
  try {
    const player = await currentPlayer(req, env);
    if (what === 'game') return gameSave(req, env, scope, player);
    // where this browser's player stands: a game's rankings, or the hub ranking
    if (what === 'ranks' && m === 'GET') {
      const out = { signedIn: !!(player && !player.guest), shown: !!player?.shown, banned: !!player?.banned };
      if (!player) return json(out);
      if (scope === 'hub') {
        const { rows } = await hubRanking(env);
        const r = rows.find(x => x.pid === player.id);
        return json({ ...out, hub: r ? { rank: r.rank, points: r.points, games: r.games } : null });
      }
      const g = validSlug(scope) ? await getGame(env, scope) : null;
      return json({ ...out, ranks: g ? await playerRanks(env, g, player.id) : [] });
    }
    if (what === 'me' && m === 'GET') {
      const c = player && !player.guest ? await renew(req, env, player) : null;
      return json({ player: publicPlayer(player), signInReady: !!(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET) }, 200, c ? { 'set-cookie': c } : {});
    }
    if (what === 'logout' && m === 'POST') {
      const token = cookieOf(req, SESSION_COOKIE);
      if (token) await env.DB.prepare('DELETE FROM player_sessions WHERE token_hash = ?').bind(await sha256(token)).run();
      return json({ ok: true }, 200, { 'set-cookie': `${SESSION_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secure(req)}` });
    }
    if (!player || player.guest) return err('Please sign in.', 401);

    // the name on rankings, and whether to appear at all
    if (what === 'profile' && m === 'PUT') {
      const body = await req.json().catch(() => ({}));
      const nick = 'nickname' in body ? cleanNickname(body.nickname) : undefined;
      if (nick === null) return err('Pick a name of 2 to 20 letters or numbers (spaces, dots, dashes and underscores are fine too).');
      if ('username' in body) {
        const r = await changeUsername(env, player.id, body.username);
        if (r.error) return err(r.error);
      }
      if (nick !== undefined) await env.DB.prepare('UPDATE players SET nickname = ? WHERE id = ?').bind(nick || null, player.id).run();
      if ('ranked' in body) await env.DB.prepare('UPDATE players SET ranked = ? WHERE id = ?').bind(body.ranked === false ? 0 : 1, player.id).run();
      const me = await currentPlayer(req, env);
      return json({ ok: true, player: publicPlayer(me) });
    }
    // is this username free? (while typing)
    if (what === 'username' && m === 'GET') {
      const r = await checkUsername(env, player.id, new URL(req.url).searchParams.get('u'));
      return json(r.error ? { ok: false, error: r.error } : { ok: true, username: r.value });
    }
    // the profile page: everything about this account
    if (what === 'report' && m === 'GET') return json(await playerReport(env, player.id));
    // put a backed-up save back (the save it replaces becomes a backup itself)
    if (what === 'backups' && action === 'restore' && m === 'POST') {
      const b = await env.DB.prepare('SELECT * FROM save_backups WHERE id = ? AND player_id = ?').bind(Number(scope), player.id).first();
      if (!b) return err('No such backup.', 404);
      // check it can be used before changing anything
      let data;
      try { data = JSON.parse(b.data); } catch { return err("This backup can't be restored.", 422); }
      const cur = await env.DB.prepare('SELECT data, summary, rev, updated_at FROM saves WHERE player_id = ? AND scope = ?').bind(player.id, b.scope).first();
      const rev = (cur?.rev || 0) + 1;
      const stmts = [];
      if (cur) stmts.push(env.DB.prepare('INSERT INTO save_backups (player_id, scope, data, summary, saved_at, reason) VALUES (?, ?, ?, ?, ?, ?)')
        .bind(player.id, b.scope, cur.data, cur.summary, cur.updated_at, 'replaced by a restored backup'));
      stmts.push(env.DB.prepare(`INSERT INTO saves (player_id, scope, data, summary, rev, updated_at, device) VALUES (?, ?, ?, ?, ?, ?, 'restore')
        ON CONFLICT(player_id, scope) DO UPDATE SET data = excluded.data, summary = excluded.summary, rev = excluded.rev, updated_at = excluded.updated_at, device = excluded.device`)
        .bind(player.id, b.scope, b.data, b.summary, rev, now()));
      stmts.push(env.DB.prepare('DELETE FROM save_backups WHERE id = ?').bind(b.id));
      const g = await getGame(env, b.scope);
      if (g) stmts.push(...scoreStatements(env, player.id, b.scope, data, await rulesFor(env, g)));
      await env.DB.batch(stmts);
      return json({ scope: b.scope, data, summary: b.summary, rev });
    }

    // forget the account and everything in it
    if (what === 'account' && m === 'DELETE') {
      for (const t of ['saves', 'save_backups', 'player_sessions', 'scores']) await env.DB.prepare(`DELETE FROM ${t} WHERE player_id = ?`).bind(player.id).run();
      await env.DB.prepare('DELETE FROM players WHERE id = ?').bind(player.id).run();
      return json({ ok: true }, 200, { 'set-cookie': `${SESSION_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secure(req)}` });
    }

    // favourites + playtime (the 'hub' scope) of a signed-in player
    if (what === 'saves') {
      if (!scope && m === 'GET') {
        const r = await env.DB.prepare("SELECT scope, data, summary, rev, updated_at FROM saves WHERE player_id = ? AND scope = 'hub'").bind(player.id).first();
        return json(r ? [{ ...r, data: JSON.parse(r.data) }] : []);
      }
      if (scope !== 'hub') return err('Unknown save.', 404);
      const cur = await env.DB.prepare('SELECT data, summary, rev, updated_at FROM saves WHERE player_id = ? AND scope = ?').bind(player.id, scope).first();
      const body = await req.json().catch(() => null);
      if (!body || typeof body.data !== 'object' || body.data === null) return err('Bad request.');
      const data = JSON.stringify(body.data);
      if (data.length > MAX_SAVE) return err('That save is too big (100 KB at most).', 413);
      // only if nothing else changed it since this device last synced (409: the page merges and tries again)
      if (action || m !== 'PUT') return err('Not found', 404);
      const base = Number(body.baseRev) || 0;
      if ((cur?.rev || 0) !== base) return json({ conflict: true, current: cur ? { ...cur, data: JSON.parse(cur.data) } : null }, 409);
      await env.DB.prepare(`INSERT INTO saves (player_id, scope, data, summary, rev, updated_at, device) VALUES (?, ?, ?, NULL, ?, ?, ?)
        ON CONFLICT(player_id, scope) DO UPDATE SET data = excluded.data, rev = excluded.rev, updated_at = excluded.updated_at, device = excluded.device`)
        .bind(player.id, scope, data, base + 1, now(), String(body.device || '').slice(0, 40)).run();
      return json({ rev: base + 1, updated_at: now() });
    }
    return err('Not found', 404);
  } catch (e) {
    console.error(e);
    return err('Something went wrong.', 500);
  }
}

// A player's account at a glance: used by their profile page and by the admin.
export async function playerReport(env, id) {
  const q = (sql, ...b) => env.DB.prepare(sql).bind(...b);
  const [players, sessions, saves, backups, games] = (await env.DB.batch([
    q('SELECT id, name, email, picture, created_at, last_login, nickname, username, username_changed_at, ranked, rank_banned FROM players WHERE id = ?', id),
    q('SELECT count(*) AS n FROM player_sessions WHERE player_id = ? AND expires_at > ?', id, Date.now()),
    q('SELECT scope, data, summary, rev, updated_at FROM saves WHERE player_id = ?', id),
    q('SELECT id, scope, summary, saved_at, reason FROM save_backups WHERE player_id = ? ORDER BY id DESC LIMIT 50', id),
    q(`SELECT slug, json_extract(data, '$.title') AS title, json_extract(data, '$.cover') AS cover, json_extract(data, '$.version') AS version,
         json_extract(data, '$.status') AS status, build FROM games`),
  ])).map(r => r.results);
  const player = players[0];
  if (!player) return null;
  const info = Object.fromEntries(games.map(g => [g.slug, { title: g.title, cover: g.cover ? `/media/${g.slug}/${encodeURIComponent(g.cover)}?v=${g.version}` : null, playable: g.status === 'published' && g.build !== null, listed: ['published', 'maintenance'].includes(g.status) }]));
  const hub = saves.find(x => x.scope === 'hub');
  const hubData = hub ? JSON.parse(hub.data) : { favs: [], stats: { games: {} } };
  const stats = hubData.stats?.games || {};
  const gameSaves = Object.fromEntries(saves.filter(x => x.scope !== 'hub').map(x => [x.scope, { summary: x.summary, updatedAt: x.updated_at, rev: x.rev }]));
  // every game the player has touched: played (playtime) or has a save
  const slugs = [...new Set([...Object.keys(stats), ...Object.keys(gameSaves)])].filter(s => info[s]);
  const list = slugs.map(slug => ({
    slug, ...info[slug],
    seconds: stats[slug]?.sec || 0, sessions: stats[slug]?.sessions || 0,
    firstPlayed: stats[slug]?.first || null, lastPlayed: stats[slug]?.last || null,
    save: gameSaves[slug] || null,
  })).sort((a, b) => (b.lastPlayed || 0) - (a.lastPlayed || 0) || b.seconds - a.seconds);
  // rankings: every game this player has a score in
  const ranks = [];
  for (const slug of [...new Set(list.map(g => g.slug))]) {
    const g = await getGame(env, slug);
    if (!g || !g.hasBuild) continue;
    for (const r of await playerRanks(env, g, id)) ranks.push({ slug, title: info[slug].title, ...r });
  }
  const hubRow = ranks.length ? (await hubRanking(env)).rows.find(x => x.pid === id) : null;
  if (!player.username) player.username = await assignUsername(env, id);
  player.usernameNext = nextChange(player.username_changed_at); delete player.username_changed_at;
  player.displayName = displayName(player);
  player.defaultName = displayName({ ...player, nickname: null });
  player.ranked = !!player.ranked; player.rankBanned = !!player.rank_banned; delete player.rank_banned;
  return {
    player, devices: sessions[0].n,
    ranks, hubRank: hubRow ? { rank: hubRow.rank, points: hubRow.points } : null,
    totals: {
      seconds: Object.values(stats).reduce((n, g) => n + (g.sec || 0), 0),
      sessions: Object.values(stats).reduce((n, g) => n + (g.sessions || 0), 0),
      games: list.length, favourites: (hubData.favs || []).filter(s => info[s]).length, saves: Object.keys(gameSaves).length,
    },
    games: list,
    favourites: (hubData.favs || []).filter(s => info[s]?.listed).map(s => ({ slug: s, title: info[s].title })),
    backups: backups.map(b => ({ ...b, title: info[b.scope]?.title || (b.scope === 'hub' ? 'Favourites & playtime' : b.scope) })),
    lastSync: saves.reduce((m, x) => (x.updated_at > m ? x.updated_at : m), ''),
  };
}

// A player's public page (/@username): only what other players may see. The
// name and @username, the month they joined, and their ranking places, if
// they're on the rankings. Never their email, Google name or picture, progress
// or playtime (those are on their own profile and in the admin only).
export async function publicProfile(env, username) {
  const p = await env.DB.prepare('SELECT id, name, nickname, username, created_at, ranked, rank_banned FROM players WHERE username = ? AND guest = 0')
    .bind(String(username).toLowerCase()).first();
  if (!p) return null;
  const out = { id: p.id, username: p.username, name: displayName(p), joined: p.created_at, shown: !!p.ranked && !p.rank_banned, places: [], hub: null };
  if (!out.shown) return out;
  for (const g of (await loadGames(env)).filter(g => isListed(g) && g.hasBuild && !g.external)) {
    for (const r of await playerRanks(env, g, p.id)) out.places.push({ slug: g.slug, game: g.title, cover: g.cover ? `/media/${g.slug}/${encodeURIComponent(g.cover)}?v=${g.version}` : null, ...r });
  }
  if (out.places.length) {
    const h = (await hubRanking(env)).rows.find(x => x.pid === p.id);
    if (h) out.hub = { rank: h.rank, points: h.points };
  }
  out.places.sort((a, b) => a.rank - b.rank);
  return out;
}
