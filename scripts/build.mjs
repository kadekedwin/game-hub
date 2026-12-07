// npm run build — writes the finished, static site to dist/ (upload that
// folder to any static host). Only published and "back soon" games go in;
// hidden and draft games are left out completely.
import fs from 'node:fs';
import path from 'node:path';
import * as C from '../src/catalog.mjs';
import { homePage, allPage, listPage, gamePage, playPage, notFoundPage } from '../src/render.mjs';

const DIST = path.join(C.ROOT, 'dist');
const write = (rel, text) => { const f = path.join(DIST, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };

fs.rmSync(DIST, { recursive: true, force: true });
const site = C.readSite();
const games = C.loadGames().filter(C.isListed);

write('index.html', homePage(site, games));
write('404.html', notFoundPage(site, games));
write('all/index.html', allPage(site, games));
write('favourites/index.html', listPage(site, games, 'favourites'));
write('recent/index.html', listPage(site, games, 'recent'));
fs.cpSync(path.join(C.ROOT, 'public', '_hub'), path.join(DIST, '_hub'), { recursive: true });

let files = 0;
for (const g of games) {
  write(`game/${g.slug}/index.html`, gamePage(site, games, g));
  if (!g.external) write(`play/${g.slug}/index.html`, playPage(site, g));
  if (fs.existsSync(C.mediaDir(g.slug))) fs.cpSync(C.mediaDir(g.slug), path.join(DIST, 'media', g.slug), { recursive: true });
  // a game that's "back soon" keeps its page but its files are not published
  if (g.status === 'published' && g.hasBuild) {
    fs.cpSync(C.buildDir(g.slug), path.join(DIST, 'games', g.slug), { recursive: true });
    files++;
  }
}

const skipped = C.loadGames().filter(g => !C.isListed(g)).map(g => `${g.slug} (${g.status})`);
console.log(`Built dist/ with ${games.length} game page(s), ${files} playable build(s).`);
if (skipped.length) console.log(`Left out: ${skipped.join(', ')}`);
