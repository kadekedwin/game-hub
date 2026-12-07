// Static file helpers shared by the dev server and the preview server.
import fs from 'node:fs';
import path from 'node:path';

import { MIME } from './shared.mjs';
export { MIME };

// join that can never climb out of `base`
export function safeJoin(base, rel) {
  const p = path.normalize(path.join(base, decodeURIComponent(rel)));
  return p === base || p.startsWith(base + path.sep) ? p : null;
}

export function sendFile(res, file, { cache = 'no-cache' } = {}) {
  let f = file;
  try {
    if (f && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
    if (!f || !fs.statSync(f).isFile()) throw new Error();
  } catch { return false; }
  res.writeHead(200, { 'content-type': MIME[path.extname(f).toLowerCase()] || 'application/octet-stream', 'cache-control': cache });
  fs.createReadStream(f).pipe(res);
  return true;
}

export const sendHTML = (res, html, status = 200) => { res.writeHead(status, { 'content-type': MIME['.html'], 'cache-control': 'no-cache' }); res.end(html); };
export const redirect = (res, to) => { res.writeHead(301, { location: to }); res.end(); };
