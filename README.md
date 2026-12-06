# Game Hub

A small static website that lists my browser games and hosts them, one path per game:

| Path | What |
|---|---|
| `/` | Home: featured game and latest games |
| `/all/` | All games, with search and genre filters |
| `/favourites/`, `/recent/` | Favourites and recently played (from this browser) |
| `/game/<slug>/` | The game's page: cover, description, controls, screenshots, "More like this" |
| `/play/<slug>/` | Plays the game full screen with a small top bar |
| `/games/<slug>/` | The game's own files (its build) |
| `/media/<slug>/` | Cover and screenshots |

No framework and no dependencies: just Node (20+).

## Run it

```bash
npm run dev        # site + admin on http://localhost:5180  (admin: /admin/)
npm run build      # writes the publishable site to dist/
npm run preview    # serves dist/ like a static host, on :5190
npm run sync       # rebuilds every game from its project folder and copies it in
```

To open the dev site from your phone on the same Wi-Fi: `HOST=0.0.0.0 npm run dev`.
The admin only works from this computer, and it asks for a password. The first time you open `/admin/`
you choose one; it's stored only as a salted hash in `.local/admin.json` (never committed). Change it in
**Site settings**. Forgot it? Delete `.local/admin.json` and set a new one.

## Games

Each game is one folder:

```
games/<slug>/
  game.json     title, tagline, description, genres, tags, controls, status, featured, order…
  media/        cover.jpg (16:9, ~1280×720) and shot-1.jpg, shot-2.jpg…
  build/        the built game: index.html + assets (not needed for link-only games)
```

The home page is generated from these folders, so adding a game never touches the site code.

### Add / edit / disable / delete

Use the admin (`npm run dev` → http://localhost:5180/admin/):

- **Add**: fill in the details, then add a cover, screenshots and the game files. Game files can be
  - **a .zip** of the built game (the folder with `index.html`), or
  - **a project folder** on this computer: it runs the build command (default `npm run build`) and copies the output (default `dist/`). Press it again, or run `npm run sync`, after changing the game. The folder path is kept in `.local/` and never committed, or
  - **an external link** (itch.io, an app store, another site).
- **Edit**: any detail, image or the game files. The web address (slug) stays fixed so links keep working.
- **Disable**: change the status:
  - *Published*: listed and playable.
  - *Back soon*: still listed but greyed out, and the play page says it's being updated. Its files aren't published.
  - *Hidden*: not on the site at all. Everything is kept for later.
  - *Draft*: not on the site yet. You can preview it in the dev server.
- **Delete**: moves the folder to `.trash/` (not committed), so it can be recovered.

### Game requirements

- A static web build: `index.html` plus files, with no server needed.
- **Relative paths**, because the game is served from `/games/<slug>/`. With Vite, set `base: './'` in `vite.config.js`.
- Save data in `localStorage` with a prefix unique to the game (Bean There uses `beanthere.*`), because all games share one site.

## Publishing

`dist/` is a plain static site. Any static host works:

- **Cloudflare Workers** (how play.kadekedwin.my.id runs): build command `npm run build`, deploy command
  `npx wrangler deploy`. `wrangler.jsonc` serves `dist/` and sends `dist/404.html` for unknown addresses
  (without it, Workers answer unknown addresses with an empty 404). Its `name` must match the Worker's name
  in the dashboard.
- **Cloudflare Pages / Netlify / Vercel**: connect the repo, build command `npm run build`, output directory `dist`.
  Every push redeploys. The build writes `dist/404.html`, which these hosts show for any unknown address.
  (On Cloudflare Pages, if the output directory isn't `dist`, there's no top-level `404.html` and Pages
  falls back to showing the home page for every address.)

The admin is never published: on the live site `/admin/` is just a 404. Edit games locally and push.
- **GitHub Pages**: build in a GitHub Action and upload `dist/`.

The workflow: change games in the admin → check on localhost → commit and push → the site updates.
Note: game builds are committed into `games/*/build/`. That's fine for small web games (a few MB). For large
builds (tens of MB), host the files elsewhere and use an external link.

## Players' data

There are no accounts. Everything personal is stored in **the player's own browser** (`localStorage`) and is never
sent anywhere:

| Key | What |
|---|---|
| `hub.favs` | Favourite games (♥) |
| `hub.stats` | Sessions and playtime per game, used by "Continue playing", "Your stats" and "Your progress". Only time while the tab is visible counts |

Games keep their own saves (e.g. `beanthere.*`). All of this stays on that device and browser, and is gone if the
player clears their site data.

## Look

"Clean light": a light sage background, white rounded cards, Nunito, and an 8-bit pixel skull logo
(`src/assets/logo.svg`, drawn on a 12×12 grid; its eyes use the `--eye` colour in `site.css`).

Pages: Home (`/`: featured game + latest games), All games (`/all/`: search + genre filter),
Favourites (`/favourites/`), Recently played (`/recent/`), each game (`/game/<slug>/`, with "Your play"
stats) and the player (`/play/<slug>/`).
