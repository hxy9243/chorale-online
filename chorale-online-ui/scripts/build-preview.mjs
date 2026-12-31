import { readFileSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const [output, bundle, privateArchive] = process.argv.slice(2);
if (!output || !bundle) throw new Error('Usage: node chorale-online-ui/scripts/build-preview.mjs <output.html> <app.bundle.js> [private-index.sqlite]');
const input = (relative) => readFileSync(new URL('../public/' + relative, import.meta.url), 'utf8');
const safeScript = (source) => source.replaceAll(/<\/script/gi, '<\\/script');
const catalog = JSON.parse(input('catalog.json'));
const data = { catalog, scores: Object.fromEntries(catalog.map(({ id }) => [id, input('scores/' + id + '.abc')])) };
if (privateArchive) {
  const db = new DatabaseSync(privateArchive, { readOnly: true });
  const hasEra = db.prepare('PRAGMA table_info(score)').all().some(({ name }) => name === 'era');
  const statement = db.prepare('SELECT id, title, composer, instruments, year, musical_key, license_conflict'
    + (hasEra ? ', era' : '') + " FROM score WHERE license_conflict <> 'true' ORDER BY rowid");
  statement.setReturnArrays(true);
  data.archive = { info: db.prepare('SELECT source, count FROM details').get(), records: statement.all() };
  db.close();
}

function asset(name, mime) {
  const contents = readFileSync(new URL('../public/assets/' + name, import.meta.url));
  return 'data:' + mime + ';base64,' + contents.toString('base64');
}
data.grandPianoUrl = asset('grand-piano.mp3', 'audio/mpeg');
const styles = ['styles.css', 'vendor/chorale-tokens.css', 'vendor/chorale-workspace/workspace.css', 'studio.css'];
const css = styles.map(input).join('\n').replaceAll(/\/assets\/([\w-]+\.woff2)/g, (_, font) => asset(font, 'font/woff2'));
const discoveryCss = input('discovery.css').replaceAll(/\/assets\/(portraits\/[\w-]+\.png)/g, (_, path) => asset(path, 'image/png'));
const main = readFileSync(bundle, 'utf8');
const notices = [
  'abcjs-LICENSE.md',
  'chorale-score-LICENSE.txt',
  'chorale-workspace/LICENSE.txt',
].map((file) => input('vendor/' + file)).concat(
  ['dm-sans', 'dm-mono', 'instrument-serif', 'grand-piano'].map((assetName) => input('assets/' + assetName + '-LICENSE.txt')),
).join('\n\n').replaceAll('-->', '--&gt;');
const template = input('index.html')
  .replaceAll('/assets/chorale.svg', asset('chorale.svg', 'image/svg+xml'))
  .replace('<link rel="stylesheet" href="/styles.css">', () => '<style>' + css + '</style>')
  .replace('<link rel="stylesheet" href="/discovery.css">', () => '<style>' + discoveryCss + '</style>')
  .replace('  <script src="/vendor/abcjs.js" defer></script>\n', '')
  .replace('  <script src="/app.mjs" type="module"></script>\n', '')
  .replace('</body>', () => '<!-- Third-party notices\n' + notices + '\n-->\n<script>'
    + safeScript(input('vendor/abcjs.js')) + '\nwindow.choralePreview=' + safeScript(JSON.stringify(data)) + ';\n'
    + safeScript(main) + '</script>\n</body>');
const html = styles.slice(1).reduce((body, file) => body.replace(`  <link rel="stylesheet" href="/${file}">\n`, ''), template);
writeFileSync(output, html, { mode: privateArchive ? 0o600 : 0o644 });
