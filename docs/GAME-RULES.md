# Game Hub: rules for a new game

Follow these when you make a game for Game Hub (play.kadekedwin.my.id), so it
uploads cleanly, runs at its own address, and its progress is kept safely on
the hub's server. Bean There Café and Snowball Fort follow all of them; use either as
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

On the hub, a game's progress is kept **on the hub's server**, for guests and
signed-in players alike, so it can't be edited in the browser. Every save is
checked against the game's own rules before it's kept.

1. **Save through `hub-save.js`.** Copy `src/hub-save.js` from Bean There Café
   or Snowball Fort into the game, unchanged. On the hub it talks to the
   server; anywhere else (`npm run dev`) it uses the browser, so the game works
   on its own too.

   ```js
   import { hubSaves } from '../hub-save.js';
   const saves = hubSaves({ key: 'mygame.save.v1' });   // the key is only used off the hub

   const data = await saves.load();     // at start, before the main menu ("Continue")
   saves.save(progress);                // at checkpoints; no need to wait for it
   saves.onRefused = () => showMessage("Your progress couldn't be saved");
   if (saves.status === 'offline') …    // couldn't load: say progress won't be saved
   ```

   Load **before** showing "Continue": the menu shows a short "Loading…" until then.
   A save the browser still has under `key` from before the game used hub
   saves is brought over to the server once, on the player's first visit
   (see `importUntil` below).
2. **Progress only, as one small JSON object** with flat fields (numbers,
   true/false, short texts, lists of ids). A few KB; 100 KB at most. Settings
   (sound, controls) aren't progress: keep them in `localStorage` as before.
3. **Save at checkpoints** (end of a level / day / run, a purchase), not every
   frame.
4. **Add `public/hub-save.json`: the rules every save must pass.** It ends up
   next to `index.html` in the build. Without it saves are kept unchecked (the
   admin shows *No save rules* on the build). Example (Bean There Café):

   ```json
   {
     "summary": "Day {day} · ${money}",
     "importUntil": "2027-03-01",
     "fields": {
       "day":   { "type": "int", "min": 1, "max": 100000,   "maxStep": 1,    "perMinute": 0.6, "importMax": 60 },
       "money": { "type": "int", "min": 0, "max": 10000000, "maxStep": 2000, "perMinute": 500, "importMax": 50000 },
       "owned": { "type": "list", "of": ["t3", "t4", "lights"] },
       "tutorialDone": { "type": "bool" }
     }
   }
   ```

   - `fields`: the **only** fields a save may have. Types: `int`, `number`,
     `bool`, `text` (`maxLength`, default 200), `list` (unique ids; `of` = the
     allowed ones, `maxItems`).
   - Numbers: `min` / `max`, and how fast they may go **up** since the previous
     save: by at most `maxStep` in one save, and by at most `perMinute` for each
     minute since the previous save (or since the player first played). Going
     down is always fine (a new game, buying something).
   - Set the limits from the game's own numbers, with room to spare: Bean
     There's day lasts 4 minutes, so `day` may go up 1 per save and 0.6 per
     minute; the most a perfect day earns is about $600, so `money` gets 2000
     per save. Too strict and real players lose progress: the dashboard lists
     **refused saves** per game and reason, so check it after a release.
   - `summary`: the one line shown on the player's profile; `{field}` is
     replaced by its value.
   - `importUntil` + `importMax`: until that date, an old in-browser save is
     brought over once, checked against `importMax` instead of the speed limits.
5. **Rankings (optional but recommended):** add `"rankings"` to `hub-save.json`.
   Each one ranks players by a number field of the save; a player's **best**
   counts (spending or starting over never drops them), and `then` breaks ties.
   The first one is the game's main ranking: its top 100 earn points on the hub
   ranking (#1 = 100 … #100 = 1).

   ```json
   "rankings": [
     { "id": "money", "title": "Most money", "field": "money", "format": "${value}", "about": "The most savings a café has had at once" },
     { "id": "wave", "title": "Highest wave", "field": "wave", "then": "fish", "format": "Wave {value} · {then} fish" }
   ]
   ```

   Pick fields that only an honest player can push up, and keep their
   `maxStep` / `perMinute` limits tight but fair: rankings are where cheating
   pays. Only signed-in players appear (under a short name they can change or
   hide); the admin can hide a player from rankings.
6. **Changing the save's shape later:** convert old saves when loading (the
   server keeps whatever the previous version saved) and update
   `hub-save.json` in the same build:

   ```js
   let data = await saves.load();
   if (data && data.money !== undefined) data = { ...data, coins: data.money }, delete data.money;
   ```

**What this stops:** editing saves in the browser, and impossible progress
(skipping levels, a million coins in one go). It can't stop a patient cheater
who changes values in the running game while staying under the limits; for
leaderboards or prizes, the server would have to keep the score itself.

**Engines:** Unity / Godot exports can call the same API from JavaScript
(`GET` / `PUT /api/player/game/<slug>` with the header `x-hub-player: 1`,
body `{ "data": {…} }`); copy what `hub-save.js` does.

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
- [ ] Progress saved through `hub-save.js`, small, at checkpoints; loaded before "Continue"
- [ ] `public/hub-save.json` with every field and generous limits (the build shows *Save rules ✓* in the admin)
- [ ] `rankings` in `hub-save.json` for the numbers worth competing on
- [ ] Works with touch on a phone (or shows a clear "turn your phone" / "needs a keyboard" message)
