// Static file helpers shared by the dev server and the preview server.
import fs from 'node:fs';
import path from 'node:path';

export const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.ico': 'image/x-icon',
  '.wasm': 'application/wasm', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.mp4': 'video/mp4', '.webm': 'video/webm',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.txt': 'text/plain; charset=utf-8', '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json',
};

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
