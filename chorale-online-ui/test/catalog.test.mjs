import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';
import { catalogResponse, clampLimit, clampPage, shuffleCatalog } from '../public/catalog.mjs';
import { exportMusicXml } from '../public/musicxml.mjs';
import { parseMusicXmlForImport } from '../public/vendor/chorale-score.mjs';
import { CHORALE_SOUNDFONT_URL, CHORALE_SOUNDFONT_VOLUME, Player, scoreTimeline } from '../public/music.mjs';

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

test('playback ignores chord-symbol accompaniment by default and honors chordsOff: false', () => {
  const abc = [
    'X:1', 'M:4/4', 'L:1/4', 'V:M clef=treble', 'V:B clef=bass', 'K:C',
    '[V:M] "C"C2 [EG]2 | "G7"G4 |]', '[V:B] C,4 | G,,4 |]',
  ].join('\n');
  const [tune] = abcjs.parseOnly(abc);
  tune.setTiming = () => [];
  const { notes, audio } = scoreTimeline(tune);
  assert.deepEqual(Array.from(notes, ({ midiPitch }) => midiPitch).sort((a, b) => a - b), [43, 48, 60, 64, 67, 67]);
  assert.equal(new Set(notes.map(({ voice }) => voice)).size, 2);
  assert.equal(audio.chordsOff, true);
  assert.equal(audio.sequence.tracks.flat().filter(({ cmd }) => cmd === 'note').length, notes.length);

  const withChords = scoreTimeline(tune, { chordsOff: false });
  assert.equal(withChords.audio.chordsOff, false);
  assert.ok(withChords.notes.length > notes.length);

  // Header %%MIDI gchordoff alone is ignored by abcjs; defaulting chordsOff: true suppresses it.
  const [gchordOffTune] = abcjs.parseOnly('X:1\n%%MIDI gchordoff\nM:4/4\nL:1/4\nK:C\n"C"C4 | "G7"G4 |]');
  gchordOffTune.setTiming = () => [];
  assert.equal(scoreTimeline(gchordOffTune).notes.length, 2);
});

test('Player uses Chorale soundfont settings and preserves pitch via rate-scaled prime', async () => {
  const calls = [];
  const started = [];
  const makeGain = () => ({
    gain: { value: 1, setTargetAtTime() {} },
    connect() {},
    disconnect() {},
  });
  const audioContext = {
    state: 'running',
    currentTime: 0,
    destination: {},
    async resume() {},
    createGain: makeGain,
    createBufferSource: () => ({
      buffer: null,
      onended: null,
      connect() {},
      disconnect() {},
      start(...args) { started.push(args); },
      stop() {},
    }),
  };
  const buffer = { duration: 4.2 };
  class FakeCreateSynth {
    async init(args) {
      calls.push(args);
      return { loaded: ['acoustic_grand_piano:C4'], cached: [], error: [] };
    }
    async prime() {}
    getAudioBuffer() { return buffer; }
  }
  const [tune] = abcjs.parseOnly('X:1\nM:4/4\nL:1/4\nQ:1/4=120\nK:C\n"C"C4 |]');
  tune.setTiming = () => [];
  const timeline = scoreTimeline(tune);
  const player = new Player(audioContext, audioContext.destination, { CreateSynth: FakeCreateSynth });
  player.load(timeline);
  player.setRate(1.5);
  await player.prepare();
  player.start();
  player.dispose();

  assert.equal(calls.length, 1);
  assert.equal(calls[0].options.soundFontUrl, CHORALE_SOUNDFONT_URL);
  assert.equal(calls[0].options.soundFontVolumeMultiplier, CHORALE_SOUNDFONT_VOLUME);
  assert.deepEqual(calls[0].options.pan, [0]);
  assert.equal(calls[0].options.chordsOff, true);
  assert.ok(Math.abs(calls[0].millisecondsPerMeasure - timeline.audio.millisecondsPerMeasure / 1.5) < 1e-6);
  assert.equal(calls[0].visualObj.setUpAudio(), timeline.audio.sequence);
  assert.equal(started.length, 1);
});

test('Player falls back to local grand piano when CreateSynth silently loads no notes', async () => {
  const originalFetch = globalThis.fetch;
  let fetchedUrl = null;
  globalThis.fetch = async (url) => {
    fetchedUrl = url;
    return { ok: true, async arrayBuffer() { return new ArrayBuffer(8); } };
  };
  try {
    const audioContext = {
      state: 'running',
      currentTime: 0,
      destination: {},
      async resume() {},
      async decodeAudioData() { return { duration: 150 }; },
      createGain: () => ({ gain: { value: 1, setTargetAtTime() {} }, connect() {}, disconnect() {} }),
    };
    class EmptyCreateSynth {
      async init() { return { loaded: [], cached: [], error: [] }; }
      async prime() { throw new Error('should not prime empty cache'); }
    }
    const [tune] = abcjs.parseOnly('X:1\nM:4/4\nL:1/4\nQ:1/4=120\nK:C\nC4 |]');
    tune.setTiming = () => [];
    const player = new Player(audioContext, audioContext.destination, { CreateSynth: EmptyCreateSynth });
    player.load(scoreTimeline(tune));
    await player.prepare();
    assert.equal(player.useFallback, true);
    assert.equal(fetchedUrl, '/assets/grand-piano.mp3');
    player.dispose();
  } finally {
    globalThis.fetch = originalFetch;
  }
});
