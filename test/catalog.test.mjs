import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';
import { exportToMusicXml, parseMusicXmlForImport } from '../public/vendor/chorale-score.mjs';
import { scoreTimeline } from '../public/music.mjs';

const { window } = new JSDOM('');
globalThis.window = window;
test.after(() => { delete globalThis.window; window.close(); });

const read = (path) => readFileSync(new URL('../public/' + path, import.meta.url), 'utf8');
const sandbox = { console };
vm.runInNewContext(read('vendor/abcjs.js'), sandbox);
const abcjs = sandbox.ABCJS;
const catalog = JSON.parse(read('catalog.json'));
const digests = new Map(read('scores/reviewed.sha256').trim().split('\n').map(line => {
  const [digest, file] = line.split(/\s+/);
  return [file, digest];
}));

test('playable records match reviewed score files and convert to pitched MusicXML', () => {
  assert.equal(new Set(catalog.map(({ id }) => id)).size, catalog.length);
  assert.equal(digests.size, catalog.length);
  for (const item of catalog) {
    assert.match(item.id, /^[a-z\d-]+$/);
    const file = item.id + '.abc';
    const abc = read('scores/' + file);
    assert.equal(createHash('sha256').update(abc).digest('hex'), digests.get(file));
    assert.ok(item.edition);
    assert.equal(new URL(item.source).protocol, 'https:');
    const [tune] = abcjs.parseOnly(abc);
    tune.setTiming = () => [];
    const timeline = scoreTimeline(tune);
    assert.ok(timeline.notes.length > 0, item.id);
    assert.ok(timeline.duration > 0, item.id);
    const xml = exportToMusicXml({ abcSource: abc });
    assert.match(xml, /<score-partwise\b/);
    assert.match(xml, /<pitch>/);
    const imported = parseMusicXmlForImport(xml);
    assert.ok(abcjs.parseOnly(imported.abc).length > 0, item.id);
    const [maxMeasure] = item.scope.match(/\d+$/) ?? [8];
    for (const note of item.annotations) {
      assert.ok(note.from >= 1 && note.from <= note.to && note.to <= Number(maxMeasure), item.id);
    }
  }
});

test('Bach excerpt retains the F-sharp in bar six and eight measures of playback', () => {
  const [tune] = abcjs.parseOnly(read('scores/bach-bwv846.abc'));
  tune.setTiming = () => [];
  const { notes, duration } = scoreTimeline(tune);
  assert.ok(Math.abs(duration - 8 * 4 * 60 / 72) < .002);
  assert.equal(notes.filter(note => note.midiPitch === 66).length, 4);
});
