// The old address (play.kadekedwin.my.id) after the move to play.pixelskull.my.id:
// every request is sent to the same page on the new domain. A visitor with a
// session (a guest's progress or a signed-in account) goes through /auth/move
// once, so they arrive recognised, with their saves.
const NEW = 'https://play.pixelskull.my.id';
const SESSION_COOKIE = 'hub_player';

// during the switch (deployed with --var MODE:pause) the old site stands still for
// a few minutes while its database is copied, so no save is lost
const PAUSE = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Pixel Skull is moving</title>
<meta http-equiv="refresh" content="30"><body style="margin:0;min-height:100vh;display:grid;place-items:center;font:16px/1.5 system-ui,sans-serif;background:#fff6e6;color:#3b2417;text-align:center">
<div><h1 style="margin:0 0 8px;font-size:26px">Pixel Skull is moving to a new home</h1><p style="margin:0">Your progress is coming along. This page reloads by itself in a minute.</p></div>`;

export default {
  async fetch(req, env) {
    if (env.MODE === 'pause') return new Response(PAUSE, { status: 503, headers: { 'content-type': 'text/html; charset=utf-8', 'retry-after': '60', 'cache-control': 'no-store' } });
    const u = new URL(req.url);
    const path = u.pathname + u.search;
    const token = (req.headers.get('cookie') || '').match(new RegExp(`(?:^|;\\s*)${SESSION_COOKIE}=([^;]+)`))?.[1];
    // only page visits carry the session across; files, API calls and the like just move
    const page = req.method === 'GET' && (req.headers.get('accept') || '').includes('text/html');
    const to = token && page && /^[A-Za-z0-9_-]{30,}$/.test(token)
      ? `${NEW}/auth/move?t=${encodeURIComponent(token)}&to=${encodeURIComponent(path)}`
      : NEW + path;
    return new Response(null, {
      status: token && page ? 302 : 301,
      // the old session cookie is cleared, so the hand-over happens only once
      headers: { location: to, 'cache-control': 'no-store', ...(token && page ? { 'set-cookie': `${SESSION_COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax` } : {}) },
    });
  },
};
