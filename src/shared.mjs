// Pure helpers shared by Node (dev server, scripts) and the Cloudflare Worker.
// No Node imports here, so the Worker can bundle it.

// published   listed and playable
// maintenance listed, greyed out, "back soon" instead of the game
// hidden      not on the site at all (files kept)
// draft       not on the site yet; previewable in the admin
export const STATUSES = ['published', 'maintenance', 'hidden', 'draft'];
export const isListed = g => g.status === 'published' || g.status === 'maintenance';

export const today = () => new Date().toISOString().slice(0, 10);
export const slugify = s => String(s).toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
export const validSlug = s => typeof s === 'string' && s.length <= 60 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(s);
export const validFile = s => typeof s === 'string' && /^[a-z0-9][a-z0-9._-]{0,80}$/i.test(s) && !s.includes('..');

export const SITE_DEFAULT = { title: 'Pixel Skull by Kadek Edwin', tagline: 'Free browser games', author: '' };

const list = v => (Array.isArray(v) ? v : String(v || '').split(','))
  .map(x => String(x).trim()).filter(Boolean).filter((x, i, a) => a.indexOf(x) === i).slice(0, 20);
// how each editable field is cleaned up before it's stored
export const FIELDS = {
  title: v => String(v || '').trim().slice(0, 80),
  tagline: v => String(v || '').trim().slice(0, 160),
  description: v => String(v || '').trim().slice(0, 6000),
  genres: list,
  tags: list,
  controls: v => String(v || '').trim().slice(0, 400),
  released: v => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? v : today()),
  status: v => (STATUSES.includes(v) ? v : 'draft'),
  featured: v => v === true || v === 'true',
  order: v => (Number.isFinite(+v) ? Math.round(+v) : 100),
  external: v => (/^https?:\/\/\S+$/i.test(String(v || '').trim()) ? String(v).trim() : ''),
  // the localStorage prefix the game saves under (e.g. "beanthere."): signed-in
  // players' saves for this game are synced to their account. Empty = not synced.
};
export const DEFAULT = () => ({
  title: '', tagline: '', description: '', genres: [], tags: [], controls: '', released: today(),
  status: 'draft', featured: false, order: 100, external: '', cover: '', screenshots: [], version: 1,
});

export const byOrder = (a, b) => (b.featured - a.featured) || (a.order - b.order) || b.released.localeCompare(a.released) || a.title.localeCompare(b.title);

export const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.ico': 'image/x-icon',
  '.wasm': 'application/wasm', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.mp4': 'video/mp4', '.webm': 'video/webm',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.txt': 'text/plain; charset=utf-8', '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json',
  '.data': 'application/octet-stream', '.bin': 'application/octet-stream', '.pck': 'application/octet-stream', '.xml': 'application/xml',
};
export const extOf = name => { const m = /\.[^./]+$/.exec(name); return m ? m[0].toLowerCase() : ''; };
