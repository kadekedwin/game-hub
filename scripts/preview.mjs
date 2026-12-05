// npm run preview — serves dist/ exactly like a static host would.
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import { ROOT } from '../src/catalog.mjs';
import { safeJoin, sendFile, redirect } from '../src/files.mjs';

const DIST = path.join(ROOT, 'dist');
const PORT = +process.env.PORT || 5190;
if (!fs.existsSync(DIST)) { console.error('No dist/ yet: run npm run build first.'); process.exit(1); }

http.createServer((req, res) => {
  const p = new URL(req.url, 'http://x').pathname;
  const file = safeJoin(DIST, p);
  // like most hosts: /game/x → /game/x/
  if (file && !p.endsWith('/') && fs.existsSync(file) && fs.statSync(file).isDirectory()) return redirect(res, p + '/');
  if (sendFile(res, file)) return;
  res.writeHead(404, { 'content-type': 'text/html; charset=utf-8' });
  fs.createReadStream(path.join(DIST, '404.html')).pipe(res);
}).listen(PORT, process.env.HOST || '127.0.0.1', () => console.log(`\n  Preview of dist/  http://localhost:${PORT}/\n`));
