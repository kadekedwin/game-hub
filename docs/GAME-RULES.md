# Game Hub: rules for a new game

Follow these when you make a game for Game Hub (play.kadekedwin.my.id), so it
uploads cleanly, runs at its own address, and its progress can sync to player
accounts. Bean There Café and Snowball Fort follow all of them; use either as
an example.

---

## 1. The build (what you upload)

Upload the **built** web game, never the source project.

- A folder with **`index.html` at the top**, plus the files it loads (`.js`,
  `.css`, `.wasm`, images, sounds…). Upload the folder, or a `.zip` of it
  (a zip with one folder inside, like `dist/`, is fine: the admin unwraps it).
- **Relative paths only.** The game runs at `/games/<slug>/`, not at the root.
  - Vite: `base: './'` in `vite.config.js`
  - Unity / Godot / Construct / GameMaker: their Web/HTML5 export already does this
- **95 MB per file at most.** The whole build can be bigger.
- Where the build comes from:

  | Made with | Build | Upload |
  |---|---|---|
  | Vite / three.js | `npm run build` | `dist/` |
  | Unity | Build Settings → **WebGL** | the output folder (`index.html`, `Build/`, `TemplateData/`) |
  | Godot | Export → **Web** | the export folder |
  | Construct / GameMaker / Phaser | **HTML5 / Web** export | the exported folder |

- Not `.exe`, `.app`, `.apk`, and not `node_modules/` or a project folder.

Every upload becomes a new **build** and goes live right away. Older builds
stay in the admin's list, so you can roll back with one click.

---

## 2. The listing (what the hub shows)

Keep the listing in the game's own repo, in a `hub/` folder, so the game repo
always has everything needed to (re)publish it:

```
my-game/
  hub/
    game.json        title, tagline, description, genres, tags, controls, status
    media/
      cover.jpg      16:9, about 1280×720 (JPG, PNG or WebP)
      shot-1.jpg …   optional screenshots, same size
```

`game.json` example:

```json
{
  "title": "My Game",
  "tagline": "One line for the cards (160 characters at most).",
  "description": "A few short paragraphs.\n\nA blank line starts a new paragraph.",
  "genres": ["Action", "Casual"],
  "tags": ["3D", "Arcade"],
  "controls": "Mouse: aim · Click: shoot\nTouch: drag to aim · tap to shoot",
  "status": "draft"
}
```

- **Web address (slug):** lowercase letters, numbers and dashes (`my-game`).
  It never changes after the game is created, so links and saves keep working.
- **Status:** `draft` (only you see it) → `published` (on the site).
  `maintenance` = "Back soon" (listed, not playable) while you fix something.

---

## 3. Saving progress

Players can play as guests (saves stay in their browser) or sign in so the
hub copies their saves to their account. For that to work automatically:

1. **Save in `localStorage`, under one prefix for the whole game.**
   Every key starts with the game's prefix and a dot, e.g. `mygame.save.v1`,
   `mygame.settings.v1`. Pick the prefix once and never change it (changing
   it loses everyone's saves). The prefix goes into the game's **Save prefix**
   field in the admin.
2. **Small JSON only.** A few KB per game; 100 KB at most in total. No
   images, audio or big blobs.
3. **Put a version in the key** (`.v1`, `.v2`) and convert old saves when
   loading, so an update never breaks someone's progress:

   ```js
   const SAVE_KEY = 'mygame.save.v2';
   let save = load(SAVE_KEY);
   if (!save) {                       // first time on v2: bring a v1 save along
     const old = load('mygame.save.v1');
     if (old) save = { ...fresh(), ...old, coins: old.money ?? 0 };
   }
   ```
4. **Save at checkpoints** (end of a level / day / run, a purchase, a settings
   change), not every frame. Each save becomes an upload for signed-in players.
5. **Read the save when the game starts** (main menu / "Continue"), not just
   once and then keep it in memory forever. After a sign-in, or when a player
   picks which save to keep, the hub restarts the game so it loads the right one.
6. **Write a one-line summary** of the progress next to the save, so the
   "which save do you want to keep?" choice can show *Day 4 vs Day 7* instead
   of just times:

   ```js
   localStorage.setItem('mygame.summary', JSON.stringify('Level 5 · 1,240 coins'));
   ```

Small helpers that never crash (private browsing can block storage):

```js
const load = (k, fallback = null) => { try { return JSON.parse(localStorage.getItem(k)) ?? fallback; } catch { return fallback; } };
const store = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage blocked: play on without saving */ } };
```

**Not supported yet:** games that save somewhere else than `localStorage`
(Unity uses IndexedDB, for example). Their saves stay on the device only,
until the hub gets its save SDK (`GameHub.save()` / `GameHub.load()`).

---

## 4. Play well in the hub

- **It runs inside the hub's player page (an iframe).** Don't depend on being
  the top window; fullscreen requests may need the hub's ⛶ button instead.
- **Phones:** make the UI fit small screens and touch (big tap targets, no
  hover-only actions). If the game really needs landscape, show a "turn your
  phone" screen instead of forcing it.
- **Sound starts after the first click/tap** (browsers block it before that).
- **No pop-ups, no tracking, no external logins.** Players' data belongs to
  the hub's sign-in.

---

## Checklist before uploading

- [ ] `npm run build` (or the engine's Web export) works, `index.html` at the top
- [ ] Opens from a sub-folder (relative paths), no files over 95 MB
- [ ] `hub/game.json`, `hub/media/cover.jpg` (16:9) and a few screenshots
- [ ] All saves under one prefix (`mygame.`), versioned, small, at checkpoints
- [ ] `mygame.summary` written when the game saves
- [ ] Works with touch on a phone (or shows a clear "turn your phone" / "needs a keyboard" message)
