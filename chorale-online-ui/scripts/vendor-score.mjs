import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const [archive] = process.argv.slice(2);
if (!archive) throw new Error('Usage: npm run vendor:score -- /path/to/chorale-score-VERSION.tgz');
const read = (entry) => execFileSync('tar', ['-xOf', resolve(archive), 'package/' + entry]);
const manifest = JSON.parse(read('package.json'));
if (manifest.name !== '@chorale/score') throw new Error('Expected an @chorale/score package archive.');
const assets = {
  'chorale-score.mjs': read(manifest.exports['./browser'].default.slice(2)),
  'chorale-score-LICENSE.txt': read('dist/browser-LICENSE.txt'),
};
for (const [name, data] of Object.entries(assets)) {
  writeFileSync(new URL('../public/vendor/' + name, import.meta.url), data);
}
console.log(`Updated the browser asset from ${manifest.name}@${manifest.version}`);
