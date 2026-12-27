import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';
import { catalogResponse, clampLimit, clampPage, shuffleCatalog } from '../public/catalog.mjs';
import { exportMusicXml } from '../public/musicxml.mjs';
import { parseMusicXmlForImport } from '../public/vendor/chorale-score.mjs';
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

test('landing search and discovery return links to reviewed editions', () => {
  const api = (path) => catalogResponse(catalog, new URL(path, 'http://localhost')).results;
  assert.deepEqual(api('/api/search?q=Pr%C3%A9lude+BWV+846').map(({ id }) => id), ['bach-bwv846']);
  assert.deepEqual(api('/api/search?q=Mozart+violin'), []);
  assert.deepEqual(api('/api/search?q='), []);
  const shuffled = api('/api/discovery');
  const reviewed = new Set(catalog.map(({ id }) => id));
  assert.equal(shuffled.length, Math.min(8, catalog.length));
  assert.equal(new Set(shuffled.map(({ id }) => id)).size, shuffled.length);
  assert.ok(shuffled.every(({ id }) => reviewed.has(id)));
  const limited = catalogResponse(catalog, new URL('/api/archive/shuffle?limit=2', 'http://localhost'));
  assert.equal(limited.source, 'curated');
  assert.equal(limited.results.length, 2);
});

test('clampLimit, clampPage, shuffleCatalog, and catalog pagination handle edge cases', () => {
  assert.equal(clampLimit(0), 1);
  assert.equal(clampLimit(-1), 1);
  assert.equal(clampLimit('51'), 50);
  assert.equal(clampLimit('abc'), 8);
  assert.equal(clampLimit(null), 8);
  assert.equal(clampLimit(NaN), 8);
  assert.equal(clampPage(0), 1);
  assert.equal(clampPage(99_999), 12_000);
  assert.equal(clampPage('abc'), 1);

  assert.equal(shuffleCatalog(catalog, NaN).length, catalog.length);
  assert.equal(shuffleCatalog(catalog, 0).length, 1);

  const many = Array.from({ length: 30 }, (_, i) => ({
    id: `item-${i}`, title: `Prelude ${i}`, composer: 'Bach', work: `BWV ${i}`,
  }));
  const page2 = catalogResponse(many, new URL('/api/search?q=bach&page=2', 'http://localhost'));
  assert.equal(page2.page, 2);
  assert.equal(page2.matches, 30);
  assert.equal(page2.results.length, 5);
});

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
    const xml = exportMusicXml(abc, item.title, item);
    assert.match(xml, /<score-partwise\b/);
    assert.match(xml, /<pitch>/);
    const document = new window.DOMParser().parseFromString(xml, 'application/xml');
    assert.equal(document.querySelector('identification > source')?.textContent, item.edition + ' | ' + item.source);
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

test('playback ignores chord-symbol accompaniment while retaining written chords and voices', () => {
  const abc = [
    'X:1', 'M:4/4', 'L:1/4', 'V:M clef=treble', 'V:B clef=bass', 'K:C',
    '[V:M] "C"C2 [EG]2 | "G7"G4 |]', '[V:B] C,4 | G,,4 |]',
  ].join('\n');
  const [tune] = abcjs.parseOnly(abc);
  tune.setTiming = () => [];
  const { notes } = scoreTimeline(tune);
  assert.deepEqual(Array.from(notes, ({ midiPitch }) => midiPitch).sort((a, b) => a - b), [43, 48, 60, 64, 67, 67]);
  assert.equal(new Set(notes.map(({ voice }) => voice)).size, 2);
  assert.ok(tune.setUpAudio().tracks.flat().filter(({ cmd }) => cmd === 'note').length > notes.length);
});
