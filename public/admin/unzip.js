// Reads a .zip in the browser (no libraries): lists its files and unpacks
// each one on demand with the browser's own DecompressionStream. Used so the
// admin can upload a game's files one by one instead of one huge zip.
const u16 = (v, o) => v.getUint16(o, true), u32 = (v, o) => v.getUint32(o, true);

export async function readZip(file) {
  // the "end of central directory" record sits in the last ~64 KB
  const tailSize = Math.min(file.size, 65557);
  const tail = new DataView(await file.slice(file.size - tailSize).arrayBuffer());
  let eocd = -1;
  for (let i = tail.byteLength - 22; i >= 0; i--) if (u32(tail, i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error("That file isn't a .zip (or it's damaged).");
  const count = u16(tail, eocd + 10), cdSize = u32(tail, eocd + 12), cdOffset = u32(tail, eocd + 16);
  if (cdOffset === 0xffffffff || count === 0xffff) throw new Error('That zip is in the extra-large "zip64" format, which isn\'t supported. Zip the folder normally (under 4 GB).');

  const cd = new DataView(await file.slice(cdOffset, cdOffset + cdSize).arrayBuffer());
  const utf8 = new TextDecoder(), latin = new TextDecoder('latin1');
  const entries = [];
  for (let p = 0, i = 0; i < count; i++) {
    if (u32(cd, p) !== 0x02014b50) throw new Error('That zip looks damaged.');
    const flags = u16(cd, p + 8), method = u16(cd, p + 10);
    const csize = u32(cd, p + 20), size = u32(cd, p + 24);
    const nameLen = u16(cd, p + 28), extraLen = u16(cd, p + 30), commentLen = u16(cd, p + 32);
    const local = u32(cd, p + 42);
    const nameBytes = new Uint8Array(cd.buffer, cd.byteOffset + p + 46, nameLen);
    const name = (flags & 0x800 ? utf8 : latin).decode(nameBytes);
    p += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith('/')) continue; // a folder entry
    if (flags & 1) throw new Error('That zip is password-protected.');
    if (method !== 0 && method !== 8) throw new Error(`${name} uses a compression this uploader can't read. Zip it with your system's normal "Compress".`);
    entries.push({ path: name, size, csize, method, local });
  }

  return entries.map(e => ({
    path: e.path,
    size: e.size,
    // the file's bytes, unpacked
    async blob() {
      const head = new DataView(await file.slice(e.local, e.local + 30).arrayBuffer());
      if (u32(head, 0) !== 0x04034b50) throw new Error(`${e.path}: damaged entry in the zip.`);
      const start = e.local + 30 + u16(head, 26) + u16(head, 28);
      const raw = file.slice(start, start + e.csize);
      if (e.method === 0) return raw;
      return new Response(raw.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob();
    },
  }));
}

// Junk that zips and folders often carry along
export const isJunk = p => /(^|\/)(__MACOSX|\.DS_Store|Thumbs\.db|\.git)(\/|$)/.test(p);

// The game's index.html must be at the top. If everything sits inside one
// folder (e.g. the zip contains "dist/"), that folder is stripped off.
export function topLevel(files) {
  const list = files.filter(f => !isJunk(f.path));
  if (list.some(f => f.path === 'index.html')) return list;
  const firsts = new Set(list.map(f => f.path.split('/')[0]));
  if (firsts.size === 1) {
    const [dir] = firsts;
    // files are plain { path, size, blob() } objects, so a copy keeps blob()
    const inner = list.map(f => ({ ...f, path: f.path.slice(dir.length + 1) }));
    if (inner.some(f => f.path === 'index.html')) return inner;
  }
  throw new Error('No index.html found at the top of the build. Upload the folder your build tool made (for example dist/), with index.html inside.');
}

export function engineOf(files) {
  const names = files.map(f => f.path.split('/').pop());
  if (names.some(n => /\.(loader|framework)\.js(\.br|\.gz|\.unityweb)?$/.test(n))) return 'unity';
  if (names.some(n => /\.pck$/.test(n))) return 'godot';
  return 'html5';
}
