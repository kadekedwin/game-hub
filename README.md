# Game Hub

My browser games in one place, at **play.kadekedwin.my.id**, with an admin to manage them, optional player
accounts (Google sign-in) that keep saves in sync, and a dashboard.

| Address | What |
|---|---|
| `/` | Home: featured game and latest games |
| `/all/` | All games, with search and genre filters |
| `/favourites/`, `/recent/` | Favourites and recently played |
| `/game/<slug>/` | A game's page: cover, description, controls, screenshots, "More like this" |
| `/play/<slug>/` | Plays the game with a small top bar |
| `/games/<slug>/` | The game's own files (its live build) |
| `/media/<slug>/` | Cover and screenshots |
| `/rankings/`, `/rankings/<slug>/` | The hub ranking and each game's rankings |
| `/profile/` | A signed-in player's profile: progress, rankings, the name on rankings |
| `/privacy/` | What's stored, and how to delete it |
| `/admin/` | The admin (password; online it will also sit behind Cloudflare Access) |

**Making a new game for the hub?** Follow [docs/GAME-RULES.md](docs/GAME-RULES.md): what to upload, the `hub/`
listing, and the save rules.

**The site's name, tagline and author** are fixed in `site.json`.

## How it works

Like the big game sites, the website and the games are kept apart, so adding or changing a game never
redeploys anything, and redeploying never touches the games:

- **The Worker** (`worker/`) renders the pages on each visit (`src/render.mjs`) and runs the admin and
  player APIs. Pure helpers shared with scripts are in `src/shared.mjs`.
- **D1** (database, `migrations/`): games, builds, players (guests too) and their progress, visit counts, the admin login.
- **R2** (files): `builds/<slug>/<n>/…` (every uploaded build, never overwritten) and `media/<slug>/…`.
- **`public/`**: the hub's own styles and scripts (`public/_hub/`) and the admin page (`public/admin/`).

Addresses never change, so favourites, playtime and old in-browser saves carry over (games bring old saves to the server once).

## Run it on this computer

```bash
npm run db:migrate   # create / update the local database (safe to run again)
npm run dev          # http://localhost:8787  (admin: /admin/)
```

Use `localhost` (not `127.0.0.1`): it's the address registered with Google for sign-in.
The local database and files live in `.wrangler/state/` (git-ignored). Google sign-in needs
`GOOGLE_CLIENT_SECRET=…` in `.dev.vars` (git-ignored); the client ID is in `wrangler.jsonc`.

Other commands:

```bash
npm run import -- --local --game ~/Code/my-game   # import a game repo (hub/ listing + dist/ build)
npm run admin:reset                                # forgot the local admin password: set a new one on /admin
```

## The admin

- **Dashboard:** visitors, plays and page views per day, top games, new players, recent activity
  (7 / 30 / 90 days). Visits are counted anonymously: no cookies, no IP addresses kept, and your own visits
  while logged in to the admin don't count.
- **Games:** add a game (details, cover, screenshots and its build in one form), edit, feature one game
  (★), set the status, delete (type its name to confirm; its files stay in storage). Every uploaded build
  (a .zip or a folder, unpacked in the browser) goes live at once; older builds stay for one-click rollback.
- **Genres:** the list games pick their genres from: add, rename (updates every game) and delete. The site's
  sidebar and filters show the genres games use.
- **Players:** everyone who signed in, with a report per player (playtime, games, saves, backups).
- **Settings:** the admin password, and how publishing works.

Statuses: *Published* (listed and playable) · *Back soon* (listed, not playable) · *Hidden* (off the site) ·
*Draft* (not on the site yet; previewable while logged in).

## Players

- **Game progress is kept on the server for everyone.** A guest is an anonymous player behind one cookie;
  signing in with Google turns it into an account (or merges it into an existing one, asking which progress
  to continue where both have some). Every save is checked against the game's `hub-save.json` (min/max and
  how fast numbers may grow), so it can't be edited in the browser. Refused saves are counted on the dashboard.
- **Rankings:** each game lists its rankings in `hub-save.json`; scores come only from accepted saves (each
  player's best counts). Signed-in players appear under a short name; the admin can hide a player.
- **Favourites and playtime** stay in the browser and are copied to the account when signed in.
- Games save through `hub-save.js`; see [docs/GAME-RULES.md](docs/GAME-RULES.md).

## Deploying

Cloudflare deploys `wrangler.jsonc` on every push to `main` (build `npm run build`, which does nothing,
then `npx wrangler deploy`). The games, their files and all player data live in D1 and R2, so a deploy
never touches them. Changing the database: add a file to `migrations/` and run
`npx wrangler d1 migrations apply pixelskull-play --remote` before pushing.

- Admin password (also the first one, before anyone else can set it): `npm run admin:password -- --remote`
- Secrets: `GOOGLE_CLIENT_SECRET` (`npx wrangler secret put GOOGLE_CLIENT_SECRET`)

## Look

"Night", a dark theme laid out like the big game sites: a slim top bar, a small sidebar, and games as big picture-only tiles (the title shows on hover), with the details on each game's page. Nunito and an 8-bit pixel skull logo; the admin keeps a light theme
(`public/_hub/logo.svg`). Games without a cover image get a generated poster: one of 8 colour pairs, their initials, genre and title.
