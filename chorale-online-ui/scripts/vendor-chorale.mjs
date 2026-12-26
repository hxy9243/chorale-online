import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const [kind, archive] = process.argv.slice(2);
if (!['score', 'workspace'].includes(kind) || !archive) {
  throw new Error('Pass a Chorale npm package archive to npm run vendor:score or npm run vendor:workspace.');
}
const read = (entry) => execFileSync('tar', ['-xOf', resolve(archive), 'package/' + entry]);
const manifest = JSON.parse(read('package.json'));
if (manifest.name !== '@chorale/' + kind) throw new Error('Expected an @chorale/' + kind + ' package archive.');
const workspaceFiles = ['workspace.mjs', 'scroll.mjs', 'pane-drag.mjs', 'workspace.css', 'LICENSE.txt'];
const assets = kind === 'workspace'
  ? Object.fromEntries(workspaceFiles.map((file) => ['chorale-workspace/' + file, read(file === 'LICENSE.txt' ? 'LICENSE' : file)]))
  : {
    'chorale-score.mjs': read(manifest.exports['./browser'].default.slice(2)),
    'chorale-score-LICENSE.txt': read('dist/browser-LICENSE.txt'),
  };
if (kind === 'workspace') mkdirSync(new URL('../public/vendor/chorale-workspace/', import.meta.url), { recursive: true });
for (const [name, data] of Object.entries(assets)) {
  writeFileSync(new URL('../public/vendor/' + name, import.meta.url), data);
}
console.log(`Updated browser assets from ${manifest.name}@${manifest.version}`);
