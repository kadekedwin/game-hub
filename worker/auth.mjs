// The admin login, inside the Worker.
// - the password is kept only as a salted PBKDF2-SHA256 hash in D1
// - logging in sets an HttpOnly cookie "<expiry>.<signature>", signed with a
//   secret that changes whenever the password does (that logs everyone out)
// - 5 wrong passwords lock the login for a minute
// Online, Cloudflare Access will sit in front of /admin and /api as well.
const COOKIE = 'hub_admin';
const SESSION_S = 7 * 24 * 3600;
const ITERATIONS = 100_000;
export const MIN_LENGTH = 8;

const enc = new TextEncoder();
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
const unhex = s => new Uint8Array(s.match(/../g).map(h => parseInt(h, 16)));
const random = n => hex(crypto.getRandomValues(new Uint8Array(n)));

async function pbkdf2(password, saltHex, iterations) {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: unhex(saltHex), iterations }, key, 256));
}
async function hmac(secret, text) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, enc.encode(text)));
}
// compare without leaking how many characters matched
function same(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

const row = env => env.DB.prepare('SELECT * FROM admin WHERE id = 1').first();
export const hasPassword = async env => !!(await row(env));

export async function setPassword(env, password) {
  if (typeof password !== 'string' || password.length < MIN_LENGTH) throw new Error(`Use at least ${MIN_LENGTH} characters.`);
  const salt = random(16);
  const hash = await pbkdf2(password, salt, ITERATIONS);
  await env.DB.prepare(`INSERT INTO admin (id, salt, hash, iterations, secret, failures, locked_until, updated_at) VALUES (1, ?, ?, ?, ?, 0, 0, ?)
    ON CONFLICT(id) DO UPDATE SET salt = excluded.salt, hash = excluded.hash, iterations = excluded.iterations, secret = excluded.secret, failures = 0, locked_until = 0, updated_at = excluded.updated_at`)
    .bind(salt, hash, ITERATIONS, random(32), new Date().toISOString()).run();
}

export async function checkPassword(env, password) {
  const r = await row(env);
  if (!r || typeof password !== 'string') return false;
  if (Date.now() < r.locked_until) throw Object.assign(new Error('Too many wrong passwords. Wait a minute and try again.'), { status: 429 });
  const ok = same(await pbkdf2(password, r.salt, r.iterations), r.hash);
  const failures = ok ? 0 : r.failures + 1;
  const locked = failures >= 5 ? Date.now() + 60_000 : 0;
  await env.DB.prepare('UPDATE admin SET failures = ?, locked_until = ? WHERE id = 1').bind(failures >= 5 ? 0 : failures, locked).run();
  return ok;
}

export async function sessionCookie(env) {
  const r = await row(env);
  const exp = Math.floor(Date.now() / 1000) + SESSION_S;
  return `${COOKIE}=${exp}.${await hmac(r.secret, String(exp))}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${SESSION_S}`;
}
export const clearCookie = () => `${COOKIE}=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0`;

export async function loggedIn(req, env) {
  const m = (req.headers.get('cookie') || '').match(new RegExp(`(?:^|;\\s*)${COOKIE}=(\\d+)\\.([a-f0-9]{64})`));
  if (!m || +m[1] < Date.now() / 1000) return false;
  const r = await row(env);
  return !!r && same(await hmac(r.secret, m[1]), m[2]);
}
