// Imports games into Game Hub's storage (D1 for the game info, R2 for the
// game files and images). Until the online admin exists, this is how a game
// gets onto the hub; afterwards it stays handy for your own games.
//
//   node scripts/import.mjs --local --game ~/Code/snowball-fort
//       a game repo: its listing from hub/ (game.json + media/), the game from dist/
//       (run the game's `npm run build` first)
//   node scripts/import.mjs --local --from <folder>
//       a folder of games laid out like the old games/ folder: <slug>/{game.json, media/, build/}
//
//   --local    the copy `npm run worker` uses on this computer
//   --remote   the real Cloudflare storage (the LIVE site); also needs --yes-live
//   --persist-to <dir>   with --local: a separate local copy (e.g. for tests)
//
// Safe by design:
// - nothing is ever deleted: removing a game will be the admin's job
// - a game's files go into a new numbered build folder only when they actually
//   changed (builds/<slug>/<n>/, never overwritten), so a player mid-game is
//   never swapped out from under; publishing = pointing the game at the new number
// - images get a new cache version only when they changed
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { FIELDS, DEFAULT, validSlug } from '../src/shared.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const args = process.argv.slice(2);
const opt = name => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
const where = args.includes('--remote') ? '--remote' : args.includes('--local') ? '--local' : null;
const home = p => p && path.resolve(p.replace(/^~(?=$|\/)/, os.homedir()));
const fail = msg => { console.error(msg); process.exit(1); };
const persist = where === '--local' && opt('--persist-to') ? ['--persist-to', home(opt('--persist-to'))] : [];

if (!where) fail('Say where to import to: --local (this computer) or --remote (the live site).');
if (where === '--remote' && !args.includes('--yes-live')) fail('This would change the LIVE site. Run again with --remote --yes-live when you really mean it.');

// ---------- what to import ----------
const sources = [];
if (opt('--game')) {
  const repo = home(opt('--game'));
  const slug = opt('--slug') || path.basename(repo);
  sources.push({ slug, json: path.join(repo, 'hub', 'game.json'), media: path.join(repo, 'hub', 'media'), build: path.join(repo, 'dist') });
} else if (opt('--from')) {
  const dir = home(opt('--from'));
  for (const slug of fs.readdirSync(dir)) {
    if (fs.existsSync(path.join(dir, slug, 'game.json'))) sources.push({ slug, json: path.join(dir, slug, 'game.json'), media: path.join(dir, slug, 'media'), build: path.join(dir, slug, 'build') });
  }
} else fail('Say what to import: --game <game repo folder> or --from <folder of games>.');
for (const s of sources) {
  if (!validSlug(s.slug)) fail(`"${s.slug}" isn't a valid web address (letters, numbers and dashes). Pass --slug.`);
  if (!fs.existsSync(s.json)) fail(`${s.slug}: no ${s.json}`);
}

// ---------- helpers ----------
const CONFIG = path.join(ROOT, 'wrangler.jsonc');
const BUCKET = 'pixelskull-play', DB = 'pixelskull-play';
function wrangler(a) {
  return new Promise((resolve, reject) => {
    const p = spawn('npx', ['-y', 'wrangler@4', ...a, ...(a.includes('--local') ? persist : []), '-c', CONFIG], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } });
    let out = '';
    p.stdout.on('data', d => { out += d; });
    p.stderr.on('data', d => { out += d; });
    p.on('close', code => (code === 0 ? resolve(out) : reject(new Error(`wrangler ${a.slice(0, 3).join(' ')} failed:\n${out.slice(-2000)}`))));
  });
}
const sql = s => (s === null || s === undefined ? 'NULL' : typeof s === 'number' ? String(s) : `'${String(s).replace(/'/g, "''")}'`);
async function query(q) {
  const out = await wrangler(['d1', 'execute', DB, where, '--json', '--command', q]);
  return JSON.parse(out.slice(out.indexOf('['))).flatMap(r => r.results || []);
}
async function pool(items, n, fn) {
  const queue = [...items];
  await Promise.all(Array.from({ length: n }, async () => { while (queue.length) await fn(queue.shift()); }));
}
const walk = dir => (fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }).flatMap(d => {
  if (d.name === '.DS_Store' || d.name === '__MACOSX') return [];
  const f = path.join(dir, d.name);
  return d.isDirectory() ? walk(f) : [f];
}) : []);
// a fingerprint of a folder: file names + contents
function fingerprint(dir) {
  const h = crypto.createHash('sha256');
  for (const f of walk(dir).sort()) { h.update(path.relative(dir, f)); h.update('\0'); h.update(fs.readFileSync(f)); h.update('\0'); }
  return h.digest('hex').slice(0, 16);
}
function engineOf(dir) {
  const names = walk(dir).map(f => path.basename(f));
  if (names.some(n => /\.(loader|framework)\.js(\.br|\.gz)?$/.test(n))) return 'unity';
  if (names.some(n => /\.pck$/.test(n))) return 'godot';
  return 'html5';
}

// ---------- import ----------
console.log(`Importing into ${where === '--local' ? 'local storage (this computer)' : 'the LIVE site'}…`);
await wrangler(['d1', 'migrations', 'apply', DB, where]);
const now = new Date().toISOString();
const statements = [];
let uploaded = 0;

for (const s of sources) {
  const raw = JSON.parse(fs.readFileSync(s.json, 'utf8'));
  const data = DEFAULT();
  for (const [k, fix] of Object.entries(FIELDS)) if (k in raw) data[k] = fix(raw[k]);
  data.cover = typeof raw.cover === 'string' ? raw.cover : '';
  data.screenshots = Array.isArray(raw.screenshots) ? raw.screenshots.filter(x => typeof x === 'string') : [];

  const [row] = await query(`SELECT data, build, built_at FROM games WHERE slug = ${sql(s.slug)}`);
  const old = row ? JSON.parse(row.data) : null;
  const builds = await query(`SELECT n, note FROM builds WHERE slug = ${sql(s.slug)} ORDER BY n`);

  // images
  const mediaFiles = walk(s.media);
  data.mediaHash = mediaFiles.length ? fingerprint(s.media) : '';
  const mediaChanged = !old || old.mediaHash !== data.mediaHash;
  data.version = !old ? (Number.isInteger(raw.version) ? raw.version : 1) : mediaChanged ? (old.version || 1) + 1 : old.version || 1;
  if (mediaChanged && mediaFiles.length) {
    await pool(mediaFiles, 4, async f => { await wrangler(['r2', 'object', 'put', `${BUCKET}/media/${s.slug}/${path.basename(f)}`, '--file', f, where]); uploaded++; });
  }

  // game files
  let build = row ? row.build : null, builtAt = row ? row.built_at : null, note = 'no game files';
  if (!data.external && fs.existsSync(path.join(s.build, 'index.html'))) {
    const hash = fingerprint(s.build);
    const same = builds.find(b => b.note === `sha:${hash}`);
    if (same) { build = same.n; note = `build ${build} (unchanged)`; }
    else {
      const files = walk(s.build);
      const bytes = files.reduce((n, f) => n + fs.statSync(f).size, 0);
      build = (builds.at(-1)?.n || 0) + 1;
      builtAt = now;
      console.log(`  ${s.slug}: uploading build ${build} (${files.length} files, ${(bytes / 1048576).toFixed(1)} MB)`);
      await pool(files, 4, async f => {
        const key = `builds/${s.slug}/${build}/${path.relative(s.build, f).split(path.sep).join('/')}`;
        await wrangler(['r2', 'object', 'put', `${BUCKET}/${key}`, '--file', f, where]);
        uploaded++;
      });
      statements.push(`INSERT INTO builds (slug, n, created_at, files, bytes, engine, note) VALUES (${sql(s.slug)}, ${build}, ${sql(now)}, ${files.length}, ${bytes}, ${sql(engineOf(s.build))}, ${sql('sha:' + hash)});`);
      note = `new build ${build}`;
    }
  } else if (!data.external) console.log(`  ${s.slug}: no game files found at ${s.build} (run the game's build first?)`);

  for (const x of data.genres) statements.push(`INSERT OR IGNORE INTO genres (name, created_at) VALUES (${sql(x)}, ${sql(now)});`);
  statements.push(`INSERT INTO games (slug, data, build, built_at, updated_at) VALUES (${sql(s.slug)}, ${sql(JSON.stringify(data))}, ${sql(build)}, ${sql(builtAt)}, ${sql(now)})
    ON CONFLICT(slug) DO UPDATE SET data = excluded.data, build = excluded.build, built_at = excluded.built_at, updated_at = excluded.updated_at;`);
  console.log(`  ${s.slug}: ${old ? 'updated' : 'added'} · ${data.status} · ${data.external ? 'external link' : note}${mediaChanged && mediaFiles.length ? ' · images updated' : ''}`);
}


const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-'));
fs.writeFileSync(path.join(dir, 'import.sql'), statements.join('\n') + '\n');
try { await wrangler(['d1', 'execute', DB, where, '--file', path.join(dir, 'import.sql')]); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
console.log(`Done: ${sources.length} game(s), ${uploaded} file(s) uploaded.`);
