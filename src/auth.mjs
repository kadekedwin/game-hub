// A simple password for the local admin.
// The password is stored only as a salted scrypt hash in .local/admin.json
// (git-ignored). Logging in gives the browser an HttpOnly session cookie;
// sessions live in memory, so restarting `npm run dev` logs you out.
// Forgot it? Delete .local/admin.json and set a new one.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { LOCAL_DIR } from './catalog.mjs';

const FILE = path.join(LOCAL_DIR, 'admin.json');
const COOKIE = 'hub_admin';
const SESSION_MS = 7 * 24 * 3600 * 1000;
export const MIN_LENGTH = 8;

const sessions = new Map(); // token -> expiry time
let failures = 0, lockedUntil = 0;

const read = () => { try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { return null; } };
const hash = (password, salt) => crypto.scryptSync(password, salt, 64).toString('hex');

export const hasPassword = () => !!read()?.hash;

export function setPassword(password) {
  if (typeof password !== 'string' || password.length < MIN_LENGTH) throw new Error(`Use at least ${MIN_LENGTH} characters.`);
  const salt = crypto.randomBytes(16).toString('hex');
  fs.mkdirSync(LOCAL_DIR, { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify({ salt, hash: hash(password, salt) }, null, 2) + '\n', { mode: 0o600 });
  sessions.clear(); // a new password logs everyone else out
}

export function checkPassword(password) {
  if (Date.now() < lockedUntil) throw Object.assign(new Error('Too many wrong passwords. Wait a minute and try again.'), { status: 429 });
  const stored = read();
  if (!stored || typeof password !== 'string') return false;
  const a = Buffer.from(hash(password, stored.salt), 'hex'), b = Buffer.from(stored.hash, 'hex');
  const ok = a.length === b.length && crypto.timingSafeEqual(a, b);
  if (ok) failures = 0;
  else if (++failures >= 5) { failures = 0; lockedUntil = Date.now() + 60_000; }
  return ok;
}

export function startSession(res) {
  const token = crypto.randomBytes(32).toString('hex');
  sessions.set(token, Date.now() + SESSION_MS);
  res.setHeader('set-cookie', `${COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_MS / 1000}`);
}

function tokenOf(req) {
  const m = (req.headers.cookie || '').match(new RegExp(`(?:^|;\\s*)${COOKIE}=([a-f0-9]{64})`));
  return m ? m[1] : null;
}

export function loggedIn(req) {
  const t = tokenOf(req), exp = t && sessions.get(t);
  if (!exp) return false;
  if (exp < Date.now()) { sessions.delete(t); return false; }
  return true;
}

export function endSession(req, res) {
  const t = tokenOf(req);
  if (t) sessions.delete(t);
  res.setHeader('set-cookie', `${COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`);
}
