// A game's save rules: the file hub-save.json at the top of its build.
// The build is uploaded by the admin, so the file is trusted; the saves come
// from players' browsers, so they're not: every save is checked against it.
//
// {
//   "summary": "Day {day} · ${money}",          the one line shown on profiles
//   "importUntil": "2027-03-01",                 optional: until then, a save from
//                                                the old in-browser storage may be
//                                                brought over once (checked against importMax)
//   "fields": {                                  the only fields a save may have
//     "day":   { "type": "int", "min": 1, "max": 100000, "maxStep": 1, "perMinute": 0.6, "importMax": 40 },
//     "money": { "type": "int", "min": 0, "max": 10000000, "maxStep": 1500, "perMinute": 400 },
//     "owned": { "type": "list", "of": ["t3", "t4"] },
//     "done":  { "type": "bool" }
//   },
//   "rankings": [                                optional: public rankings (worker/rankings.mjs)
//     { "id": "money", "title": "Most money", "field": "money", "format": "${value}",
//       "about": "The most savings a café has had" },
//     { "id": "wave", "title": "Highest wave", "field": "wave", "then": "fish", "format": "Wave {value} · {then} fish" }
//   ]
// }
//
// Rankings: a player's best value of `field` counts (`then` breaks ties); the
// first ranking is the game's main one (it gives points on the hub ranking).
//
// Types: int, number, bool, text (maxLength, default 200), list (unique
// strings; `of` = the allowed values, `maxItems`).
// Numbers: min / max; and how fast they may go UP compared with the previous
// save: by at most `maxStep` in one save, and by at most `perMinute` for each
// minute since the previous save (or since this player first played). Going
// down is always fine (a new game, buying something).
const TYPES = new Set(['int', 'number', 'bool', 'text', 'list']);
const isNum = v => typeof v === 'number' && Number.isFinite(v);

// throws a readable message when the file itself is wrong
export function parseRules(text) {
  let r;
  try { r = JSON.parse(text); } catch { throw new Error("hub-save.json isn't valid JSON."); }
  if (!r || typeof r !== 'object' || !r.fields || typeof r.fields !== 'object') throw new Error('hub-save.json needs a "fields" object.');
  for (const [k, f] of Object.entries(r.fields)) {
    if (!f || !TYPES.has(f.type)) throw new Error(`hub-save.json: "${k}" needs a type (int, number, bool, text or list).`);
    for (const n of ['min', 'max', 'maxStep', 'perMinute', 'importMax', 'maxLength', 'maxItems']) if (n in f && !isNum(f[n])) throw new Error(`hub-save.json: "${k}.${n}" must be a number.`);
    if ('of' in f && !(Array.isArray(f.of) && f.of.every(x => typeof x === 'string'))) throw new Error(`hub-save.json: "${k}.of" must be a list of strings.`);
  }
  if (r.importUntil && Number.isNaN(Date.parse(r.importUntil))) throw new Error('hub-save.json: "importUntil" must be a date like 2027-03-01.');
  if (r.rankings !== undefined) {
    if (!Array.isArray(r.rankings) || r.rankings.length > 4) throw new Error('hub-save.json: "rankings" must be a list (4 at most).');
    const ids = new Set();
    for (const b of r.rankings) {
      const numeric = k => typeof k === 'string' && ['int', 'number'].includes(r.fields[k]?.type);
      if (!b || !/^[a-z0-9-]{1,30}$/.test(b.id || '') || ids.has(b.id)) throw new Error('hub-save.json: every ranking needs its own "id" (lowercase letters, numbers, dashes).');
      if (typeof b.title !== 'string' || !b.title.trim()) throw new Error(`hub-save.json: ranking "${b.id}" needs a "title".`);
      if (!numeric(b.field)) throw new Error(`hub-save.json: ranking "${b.id}": "field" must be a number field.`);
      if (b.then !== undefined && !numeric(b.then)) throw new Error(`hub-save.json: ranking "${b.id}": "then" must be a number field.`);
      ids.add(b.id);
    }
  } else r.rankings = [];
  return r;
}

// null when the save is fine, otherwise why not (short, shown to the admin)
export function checkSave(rules, data, prev, { now = Date.now(), startedAt, legacy = false } = {}) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return 'not a save';
  if (!rules) return null;
  const F = rules.fields;
  for (const k of Object.keys(data)) if (!(k in F)) return `unknown field "${k}"`;
  // bringing an old in-browser save over: once, before any server save, while allowed
  const importing = legacy && !prev && rules.importUntil && now < Date.parse(rules.importUntil);
  if (legacy && !importing) return 'old save not accepted';
  const since = prev ? Date.parse(prev.at) : Date.parse(startedAt || 0);
  const minutes = Math.max(0, (now - (Number.isNaN(since) ? now : since)) / 60000);
  for (const [k, f] of Object.entries(F)) {
    if (!(k in data)) continue;
    const v = data[k];
    if (f.type === 'bool') { if (typeof v !== 'boolean') return `${k}: not true/false`; continue; }
    if (f.type === 'text') { if (typeof v !== 'string' || v.length > (f.maxLength ?? 200)) return `${k}: not a short text`; continue; }
    if (f.type === 'list') {
      if (!Array.isArray(v) || v.some(x => typeof x !== 'string') || new Set(v).size !== v.length) return `${k}: not a list`;
      if (f.of && v.some(x => !f.of.includes(x))) return `${k}: unknown item`;
      if (v.length > (f.maxItems ?? (f.of ? f.of.length : 100))) return `${k}: too many items`;
      continue;
    }
    if (!isNum(v) || (f.type === 'int' && !Number.isInteger(v))) return `${k}: not a number`;
    const max = importing && 'importMax' in f ? f.importMax : f.max;
    if ('min' in f && v < f.min) return `${k}: below ${f.min}`;
    if (max !== undefined && v > max) return `${k}: above ${max}`;
    if (importing) continue;
    const before = isNum(prev?.data?.[k]) ? prev.data[k] : (f.min ?? 0);
    const up = v - before;
    if (up <= 1e-9) continue;
    if ('maxStep' in f && up > f.maxStep + 1e-9) return `${k}: jumped too far in one save`;
    if ('perMinute' in f && up > f.perMinute * minutes + 1e-9) return `${k}: went up too fast`;
  }
  return null;
}

export function summaryOf(rules, data) {
  if (!rules?.summary || !data) return null;
  return String(rules.summary).replace(/\{(\w+)\}/g, (_, k) => {
    const v = data[k];
    return isNum(v) ? String(Number.isInteger(v) ? v : Math.round(v * 10) / 10) : v == null ? '' : String(v);
  }).slice(0, 120);
}

// a game's rules (cached per build: a build's files never change)
const cache = new Map();
export async function loadRules(env, g) {
  if (!g?.hasBuild && !(g?.build >= 1)) return null;
  const key = `${g.slug}/${g.build}`;
  if (!cache.has(key)) {
    const obj = await env.FILES.get(`builds/${key}/hub-save.json`);
    let r = null;
    if (obj) { try { r = parseRules(await obj.text()); } catch (e) { r = { broken: e.message, fields: {}, rankings: [] }; } }
    cache.set(key, r);
  }
  return cache.get(key);
}
