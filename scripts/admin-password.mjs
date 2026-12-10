// Sets the admin password straight in the database, so nobody can claim the
// admin before you do on a fresh site. Asks for it twice with hidden typing;
// only a salted PBKDF2-SHA256 hash is stored (the same as worker/auth.mjs).
//
//   npm run admin:password -- --remote   the LIVE site
//   npm run admin:password -- --local    this computer
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const where = process.argv.includes('--remote') ? '--remote' : process.argv.includes('--local') ? '--local' : null;
if (!where) { console.error('Say where: --remote (the live site) or --local (this computer).'); process.exit(1); }

// hidden typing: nothing is echoed (keys typed ahead are kept for the next question)
let pending = '';
function ask(question) {
  return new Promise(resolve => {
    const { stdin, stdout } = process;
    stdout.write(question);
    const raw = stdin.isTTY;
    const take = () => {
      const i = pending.search(/[\r\n]/);
      if (i < 0) return false;
      const line = pending.slice(0, i);
      pending = pending.slice(i + 1).replace(/^\n/, '');
      stdin.off('data', on); if (raw) stdin.setRawMode(false); stdin.pause(); stdout.write('\n');
      resolve(line);
      return true;
    };
    const on = ch => {
      for (const c of ch) {
        if (c === '\u0003') { stdout.write('\n'); process.exit(1); }                 // Ctrl-C
        if (c === '\u007f' || c === '\b') pending = pending.slice(0, -1); else pending += c;
      }
      take();
    };
    if (raw) stdin.setRawMode(true);
    stdin.setEncoding('utf8');
    stdin.on('data', on);
    // no keyboard to read from (e.g. Claude Code's "!" prompt): say so instead of hanging
    stdin.once('end', () => { stdout.write('\n'); console.error('Nothing to read the password from here. Run this in your own Terminal app.'); process.exit(1); });
    if (!take()) stdin.resume();
  });
}

const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
const ITERATIONS = 100_000;
const pw = await ask(`New admin password for the ${where === '--remote' ? 'LIVE site' : 'local hub'}: `);
if (pw.length < 8) { console.error('Use at least 8 characters.'); process.exit(1); }
if ((await ask('Type it again: ')) !== pw) { console.error("They don't match. Nothing was changed."); process.exit(1); }

const salt = crypto.getRandomValues(new Uint8Array(16));
const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveBits']);
const hash = hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ITERATIONS }, key, 256));
const secret = hex(crypto.getRandomValues(new Uint8Array(32)));
const sql = `INSERT INTO admin (id, salt, hash, iterations, secret, failures, locked_until, updated_at) VALUES (1, '${hex(salt)}', '${hash}', ${ITERATIONS}, '${secret}', 0, 0, '${new Date().toISOString()}')
  ON CONFLICT(id) DO UPDATE SET salt = excluded.salt, hash = excluded.hash, iterations = excluded.iterations, secret = excluded.secret, failures = 0, locked_until = 0, updated_at = excluded.updated_at;\n`;

const dir = mkdtempSync(path.join(tmpdir(), 'hub-'));
try {
  writeFileSync(path.join(dir, 'admin.sql'), sql, { mode: 0o600 });
  // --persist-to <dir>: a separate local copy (for tests)
  const k = process.argv.indexOf('--persist-to'), persist = where === '--local' && k > 0 ? ['--persist-to', process.argv[k + 1]] : [];
  const r = spawnSync('npx', ['-y', 'wrangler@4', 'd1', 'execute', 'pixelskull-play', where, ...persist, '--file', path.join(dir, 'admin.sql')], { cwd: ROOT, encoding: 'utf8' });
  if (r.status !== 0) { console.error('Saving failed:\n' + (r.stderr || r.stdout).slice(-800)); process.exit(1); }
  console.log(`✓ Admin password set for the ${where === '--remote' ? 'live site' : 'local hub'}. Log in at /admin with it.`);
} finally { rmSync(dir, { recursive: true, force: true }); }
