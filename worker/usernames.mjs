// Usernames: the @handle on a player's public page (/@soggy_waffle_4821).
// Every account gets a random one; the player can change it, the first time
// at once (e.g. right after signing up), then once every 7 days.
const ADJ = ['soggy', 'crispy', 'sleepy', 'grumpy', 'wobbly', 'sneaky', 'fluffy', 'spicy', 'salty', 'sparkly', 'cosmic', 'tiny', 'chunky',
  'dizzy', 'fuzzy', 'jolly', 'lumpy', 'moody', 'noisy', 'quirky', 'rusty', 'silly', 'squishy', 'toasty', 'wiggly', 'zesty', 'bouncy',
  'cheesy', 'crunchy', 'frosty', 'giddy', 'goofy', 'jumpy', 'lazy', 'minty', 'nifty', 'peppy', 'stinky', 'sassy', 'feral',
  'chaotic', 'haunted', 'suspicious', 'unhinged', 'sweaty', 'crusty', 'smol', 'thicc', 'dramatic', 'confused', 'sus', 'electric', 'turbo'];
const NOUN = ['waffle', 'penguin', 'walrus', 'noodle', 'pickle', 'potato', 'muffin', 'taco', 'goblin', 'llama', 'otter', 'cactus', 'dumpling',
  'nugget', 'pancake', 'burrito', 'raccoon', 'panda', 'hamster', 'turnip', 'meatball', 'biscuit', 'sloth', 'octopus', 'mango', 'platypus',
  'yeti', 'gremlin', 'donut', 'pretzel', 'croissant', 'seal', 'igloo', 'bean', 'skull', 'pixel', 'toaster', 'spatula', 'banana', 'goose',
  'frog', 'shrimp', 'possum', 'capybara', 'axolotl', 'pigeon', 'moth', 'teapot', 'sock', 'blobfish', 'wizard', 'cabbage', 'crouton'];
const RESERVED = new Set(['admin', 'administrator', 'root', 'system', 'support', 'help', 'staff', 'mod', 'moderator', 'official', 'owner',
  'pixelskull', 'pixel_skull', 'pixel.skull', 'google', 'guest', 'player', 'players', 'user', 'me', 'you', 'profile', 'rankings', 'api',
  'auth', 'null', 'undefined', 'anonymous', 'everyone', 'nobody']);
export const USERNAME_DAYS = 7;
const pick = a => a[crypto.getRandomValues(new Uint32Array(1))[0] % a.length];
const randomName = () => `${pick(ADJ)}_${pick(NOUN)}_${1000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 9000)}`;

// a valid username, or { error }
export function cleanUsername(v) {
  const s = String(v ?? '').trim().replace(/^@+/, '').toLowerCase();
  if (s.length < 3 || s.length > 24) return { error: 'Use 3 to 24 characters.' };
  if (!/^[a-z][a-z0-9_.]*$/.test(s)) return { error: 'Start with a letter; then letters, numbers, dots and underscores.' };
  if (/\.\.|__|\.$/.test(s)) return { error: "No two dots or underscores in a row, and it can't end with a dot." };
  if (RESERVED.has(s) || /admin|pixel.?skull|moderator/.test(s)) return { error: 'That username is reserved.' };
  return { value: s };
}
const taken = e => /UNIQUE/i.test(String(e?.message || e));

// give a player without a username a random one (accounts only); returns it
export async function assignUsername(env, id) {
  for (let i = 0; i < 10; i++) {
    const name = randomName();
    try {
      const r = await env.DB.prepare('UPDATE players SET username = ? WHERE id = ? AND username IS NULL AND guest = 0').bind(name, id).run();
      if (!r.meta.changes) break; // already has one (or is a guest)
      return name;
    } catch (e) { if (!taken(e)) throw e; }
  }
  return (await env.DB.prepare('SELECT username FROM players WHERE id = ?').bind(id).first())?.username || null;
}

// when this player may change their username again (null: now)
export function nextChange(changedAt) {
  if (!changedAt) return null;
  const t = new Date(changedAt).getTime() + USERNAME_DAYS * 864e5;
  return t > Date.now() ? new Date(t).toISOString() : null;
}

// is this username free for this player? → { value } or { error }
export async function checkUsername(env, playerId, wanted) {
  const c = cleanUsername(wanted);
  if (c.error) return c;
  const row = await env.DB.prepare('SELECT id FROM players WHERE username = ?').bind(c.value).first();
  if (row && row.id !== playerId) return { error: 'That username is taken.' };
  return c;
}

// the player's own change → { username } or { error }
export async function changeUsername(env, playerId, wanted) {
  const me = await env.DB.prepare('SELECT username, username_changed_at FROM players WHERE id = ?').bind(playerId).first();
  const c = await checkUsername(env, playerId, wanted);
  if (c.error) return c;
  if (c.value === me.username) return { username: me.username };
  const next = nextChange(me.username_changed_at);
  if (next) return { error: `You can change your username again on ${new Date(next).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })}.` };
  try {
    await env.DB.prepare('UPDATE players SET username = ?, username_changed_at = ? WHERE id = ?').bind(c.value, new Date().toISOString(), playerId).run();
  } catch (e) { if (taken(e)) return { error: 'That username is taken.' }; throw e; }
  return { username: c.value };
}

// the admin resets an unsuitable one: a new random name, which the player may change at once
export async function resetUsername(env, playerId) {
  await env.DB.prepare('UPDATE players SET username = NULL, username_changed_at = NULL WHERE id = ? AND guest = 0').bind(playerId).run();
  return assignUsername(env, playerId);
}
