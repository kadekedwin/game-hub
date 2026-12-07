// The catalog: every game is one folder in games/<slug>/ with
//   game.json   the details (title, description, status, …)
//   media/      cover + screenshots
//   build/      the playable files (index.html + assets) — absent for link-only games
// Local-only info (where a game's source project lives on this computer) is
// kept in .local/sources.json, which is not committed.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const GAMES_DIR = path.join(ROOT, 'games');
export const LOCAL_DIR = path.join(ROOT, '.local');
export const TRASH_DIR = path.join(ROOT, '.trash');
const SITE_FILE = path.join(ROOT, 'site.json');
const SOURCES_FILE = path.join(LOCAL_DIR, 'sources.json');

import { STATUSES, isListed, today, slugify, validSlug, validFile, SITE_DEFAULT, FIELDS, DEFAULT, byOrder } from './shared.mjs';
export { STATUSES, isListed, today, slugify, validSlug, validFile, byOrder };

const readJSON = (file, fallback) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } };
const writeJSON = (file, data) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n'); };

// ---------- site settings ----------
export const readSite = () => ({ ...SITE_DEFAULT, ...readJSON(SITE_FILE, {}) });
export function writeSite(data) {
  const s = readSite();
  for (const k of Object.keys(SITE_DEFAULT)) if (typeof data[k] === 'string') s[k] = data[k].trim();
  writeJSON(SITE_FILE, s);
  return s;
}

// ---------- games ----------
export const gameDir = slug => path.join(GAMES_DIR, slug);
export const mediaDir = slug => path.join(gameDir(slug), 'media');
export const buildDir = slug => path.join(gameDir(slug), 'build');
export const exists = slug => validSlug(slug) && fs.existsSync(path.join(gameDir(slug), 'game.json'));

function decorate(slug, data) {
  const g = { ...DEFAULT(), ...data, slug };
  const idx = path.join(buildDir(slug), 'index.html');
  g.hasBuild = fs.existsSync(idx);
  g.builtAt = g.hasBuild ? fs.statSync(idx).mtime.toISOString() : null;
  g.playable = !!(g.external || g.hasBuild);
  return g;
}

export function readGame(slug) {
  if (!exists(slug)) return null;
  return decorate(slug, readJSON(path.join(gameDir(slug), 'game.json'), {}));
}

export function loadGames() {
  if (!fs.existsSync(GAMES_DIR)) return [];
  return fs.readdirSync(GAMES_DIR).filter(exists).map(readGame).sort(byOrder);
}


// only what belongs in game.json (no derived fields)
function stored(g) {
  const out = {};
  for (const k of Object.keys(DEFAULT())) out[k] = g[k];
  return out;
}

// only one game is featured at a time: featuring one un-features the rest
function onlyFeatured(slug) {
  for (const other of fs.readdirSync(GAMES_DIR)) {
    if (other === slug || !exists(other)) continue;
    const o = readGame(other);
    if (o?.featured) { o.featured = false; writeJSON(path.join(gameDir(other), 'game.json'), stored(o)); }
  }
}

export function createGame(input) {
  const slug = input.slug ? String(input.slug) : slugify(input.title || '');
  if (!validSlug(slug)) throw new Error('Pick a title or a slug with letters and numbers (e.g. my-game).');
  if (fs.existsSync(gameDir(slug))) throw new Error(`A game with the slug "${slug}" already exists.`);
  const g = DEFAULT();
  for (const [k, fix] of Object.entries(FIELDS)) if (k in input) g[k] = fix(input[k]);
  if (!g.title) throw new Error('The title is required.');
  fs.mkdirSync(mediaDir(slug), { recursive: true });
  writeJSON(path.join(gameDir(slug), 'game.json'), g);
  if (g.featured) onlyFeatured(slug);
  return readGame(slug);
}

export function updateGame(slug, input) {
  const g = readGame(slug);
  if (!g) throw new Error('No such game.');
  for (const [k, fix] of Object.entries(FIELDS)) if (k in input) g[k] = fix(input[k]);
  if (!g.title) throw new Error('The title is required.');
  writeJSON(path.join(gameDir(slug), 'game.json'), stored(g));
  if (g.featured) onlyFeatured(slug);
  return readGame(slug);
}

const bump = g => { g.version = (g.version || 1) + 1; };

// "Delete" moves the folder to .trash/ (not committed) so a slip is recoverable.
export function deleteGame(slug) {
  if (!exists(slug)) throw new Error('No such game.');
  fs.mkdirSync(TRASH_DIR, { recursive: true });
  const to = path.join(TRASH_DIR, `${slug}-${Date.now()}`);
  fs.renameSync(gameDir(slug), to);
  const src = readJSON(SOURCES_FILE, {});
  if (src[slug]) { delete src[slug]; writeJSON(SOURCES_FILE, src); }
  return to;
}

// ---------- media ----------
const IMAGE_EXT = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif' };
export const imageExt = (type, name = '') => IMAGE_EXT[type] || (/\.(jpe?g|png|webp|gif)$/i.exec(name)?.[0].toLowerCase().replace('jpeg', 'jpg')) || null;

export function setCover(slug, buf, ext) {
  const g = readGame(slug);
  if (g.cover) fs.rmSync(path.join(mediaDir(slug), g.cover), { force: true });
  g.cover = `cover${ext}`;
  fs.mkdirSync(mediaDir(slug), { recursive: true });
  fs.writeFileSync(path.join(mediaDir(slug), g.cover), buf);
  bump(g);
  writeJSON(path.join(gameDir(slug), 'game.json'), stored(g));
  return readGame(slug);
}

export function addScreenshot(slug, buf, ext) {
  const g = readGame(slug);
  let n = 1;
  while (g.screenshots.some(s => s.startsWith(`shot-${n}.`))) n++;
  const name = `shot-${n}${ext}`;
  fs.mkdirSync(mediaDir(slug), { recursive: true });
  fs.writeFileSync(path.join(mediaDir(slug), name), buf);
  g.screenshots.push(name);
  bump(g);
  writeJSON(path.join(gameDir(slug), 'game.json'), stored(g));
  return readGame(slug);
}

export function removeScreenshot(slug, name) {
  const g = readGame(slug);
  if (!g.screenshots.includes(name)) throw new Error('No such screenshot.');
  fs.rmSync(path.join(mediaDir(slug), name), { force: true });
  g.screenshots = g.screenshots.filter(s => s !== name);
  writeJSON(path.join(gameDir(slug), 'game.json'), stored(g));
  return readGame(slug);
}

export function moveScreenshot(slug, name, dir) {
  const g = readGame(slug);
  const i = g.screenshots.indexOf(name), j = i + (dir < 0 ? -1 : 1);
  if (i < 0 || j < 0 || j >= g.screenshots.length) return g;
  [g.screenshots[i], g.screenshots[j]] = [g.screenshots[j], g.screenshots[i]];
  writeJSON(path.join(gameDir(slug), 'game.json'), stored(g));
  return readGame(slug);
}

// ---------- the playable build ----------
// Finds the folder that holds index.html (the folder itself, or a single
// folder inside it, as zips often have) and copies it to games/<slug>/build.
export function installBuild(slug, fromDir) {
  let root = fromDir;
  if (!fs.existsSync(path.join(root, 'index.html'))) {
    const inner = fs.readdirSync(root).filter(n => !n.startsWith('.') && n !== '__MACOSX');
    if (inner.length === 1 && fs.existsSync(path.join(root, inner[0], 'index.html'))) root = path.join(root, inner[0]);
    else throw new Error('No index.html found at the top of the build.');
  }
  const to = buildDir(slug);
  fs.rmSync(to, { recursive: true, force: true });
  fs.cpSync(root, to, { recursive: true, filter: s => !/(^|[/\\])(\.DS_Store|__MACOSX)$/.test(s) });
  const g = readGame(slug);
  bump(g);
  writeJSON(path.join(gameDir(slug), 'game.json'), stored(g));
  return readGame(slug);
}

export function removeBuild(slug) {
  fs.rmSync(buildDir(slug), { recursive: true, force: true });
  return readGame(slug);
}

const run = (cmd, args, opts) => new Promise((resolve, reject) => {
  const p = spawn(cmd, args, { ...opts, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  p.stdout.on('data', d => { log += d; });
  p.stderr.on('data', d => { log += d; });
  p.on('error', reject);
  p.on('close', code => (code === 0 ? resolve(log) : reject(new Error(`${cmd} exited with ${code}\n${log.slice(-3000)}`))));
});

export async function installZip(slug, zipFile) {
  const tmp = fs.mkdtempSync(path.join(LOCAL_DIR, 'unzip-'));
  try {
    await run('unzip', ['-q', '-o', zipFile, '-d', tmp]);
    return installBuild(slug, tmp);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

// ---------- local source projects ("build from folder") ----------
export const readSources = () => readJSON(SOURCES_FILE, {});
export function setSource(slug, { project, command = 'npm run build', output = 'dist' }) {
  const all = readSources();
  if (!project) { delete all[slug]; writeJSON(SOURCES_FILE, all); return null; }
  const dir = path.resolve(String(project).replace(/^~(?=$|\/)/, process.env.HOME || '~'));
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) throw new Error(`Folder not found: ${dir}`);
  all[slug] = { project: dir, command: String(command).trim() || 'npm run build', output: String(output).trim() || 'dist' };
  writeJSON(SOURCES_FILE, all);
  return all[slug];
}

// Runs the project's build command, then copies its output in.
export async function buildFromSource(slug) {
  const src = readSources()[slug];
  if (!src) throw new Error('No project folder set for this game.');
  const log = await run(process.env.SHELL || '/bin/sh', ['-lc', src.command], { cwd: src.project });
  const out = path.resolve(src.project, src.output);
  if (!out.startsWith(src.project)) throw new Error('The output folder must be inside the project.');
  return { game: installBuild(slug, out), log: log.slice(-2000) };
}
