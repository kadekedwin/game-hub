// Counts page views and daily visitors for the admin dashboard, without
// cookies and without keeping IP addresses (see migrations/0004_analytics.sql).
// Runs after the page has been sent (ctx.waitUntil), so it never slows a page down.
const BOT = /bot|crawl|spider|slurp|preview|monitor|curl|wget|headless|lighthouse|python|httpclient/i;
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');

let salt = null;
async function secret(env) {
  if (salt) return salt;
  const row = await env.DB.prepare('SELECT secret FROM analytics_salt WHERE id = 1').first();
  if (row) return (salt = row.secret);
  const s = hex(crypto.getRandomValues(new Uint8Array(32)));
  await env.DB.prepare('INSERT OR IGNORE INTO analytics_salt (id, secret) VALUES (1, ?)').bind(s).run();
  return (salt = (await env.DB.prepare('SELECT secret FROM analytics_salt WHERE id = 1').first()).secret);
}

export function countView(req, env, ctx, kind, slug = '') {
  const ua = req.headers.get('user-agent') || '';
  // skip bots, link previews / prefetches, and HEAD requests
  if (req.method !== 'GET' || BOT.test(ua) || /prefetch|prerender/i.test(req.headers.get('sec-purpose') || req.headers.get('purpose') || '')) return;
  ctx.waitUntil((async () => {
    try {
      const day = new Date().toISOString().slice(0, 10);
      const ip = req.headers.get('cf-connecting-ip') || req.headers.get('x-forwarded-for') || 'local';
      const id = hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${await secret(env)}|${day}|${ip}|${ua}`))).slice(0, 20);
      const signedIn = /(?:^|;\s*)hub_player=/.test(req.headers.get('cookie') || '') ? 1 : 0;
      await env.DB.batch([
        env.DB.prepare('INSERT INTO page_views (day, kind, slug, views) VALUES (?, ?, ?, 1) ON CONFLICT(day, kind, slug) DO UPDATE SET views = views + 1').bind(day, kind, slug),
        env.DB.prepare('INSERT INTO daily_visitors (day, hash, signed_in) VALUES (?, ?, ?) ON CONFLICT(day, hash) DO UPDATE SET signed_in = max(signed_in, excluded.signed_in)').bind(day, id, signedIn),
      ]);
      // now and then, forget old visitor hashes (the daily counts stay in page_views)
      if (Math.random() < 0.01) {
        const old = new Date(Date.now() - 400 * 864e5).toISOString().slice(0, 10);
        await env.DB.prepare('DELETE FROM daily_visitors WHERE day < ?').bind(old).run();
      }
    } catch (e) { console.error('analytics', e); }
  })());
}
