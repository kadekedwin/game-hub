// npm run sync [slug…] — rebuilds games from their project folders on this
// computer (set in the admin under "Game files → From a project folder") and
// copies the fresh builds in. With no slugs it does every game that has one.
import * as C from '../src/catalog.mjs';

const sources = C.readSources();
const wanted = process.argv.slice(2);
const slugs = (wanted.length ? wanted : Object.keys(sources)).filter(s => C.exists(s));
if (!slugs.length) { console.log('No games with a project folder yet. Set one in the admin.'); process.exit(0); }

let failed = 0;
for (const slug of slugs) {
  if (!sources[slug]) { console.log(`- ${slug}: no project folder set, skipped`); continue; }
  process.stdout.write(`- ${slug}: building in ${sources[slug].project} … `);
  try {
    await C.buildFromSource(slug);
    console.log('done');
  } catch (e) {
    failed++;
    console.log('FAILED\n' + e.message);
  }
}
process.exit(failed ? 1 : 0);
