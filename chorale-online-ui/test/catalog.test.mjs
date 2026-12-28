import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';
import { catalogResponse, clampLimit, clampPage, shuffleCatalog } from '../public/catalog.mjs';
import { exportMusicXml } from '../public/musicxml.mjs';
import { parseMusicXmlForImport } from '../public/vendor/chorale-score.mjs';
import {
  CHORALE_SOUNDFONT_URL,
  CHORALE_SOUNDFONT_VOLUME,
  DEFAULT_TEMPO_BPM,
  Player,
  buildScoreTempoMap,
  computePianoSlotGains,
  normalizeVelocity,
  scoreTimeline,
  warpTimelineEvents,
} from '../public/music.mjs';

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

test('scoreTimeline keeps inline tempo playback, SoundFont sequence, and measure highlights strictly synced', () => {
  const abc = [
    'X:1', 'M:4/4', 'L:1/4', 'Q:1/4=60', 'K:C',
    'V:1 treble', 'V:2 bass',
    'V:1', 'C D E F | G A [Q:1/4=120] B c | !pp![Q:1/4=240] d e f g |',
    'V:2', 'C, D, E, F, | G, A, B, C | D E F G |',
  ].join('\n');
  // Use a base (no inline Q) parse to mirror renderEngravedScore's constant-tempo setTiming() & setUpAudio().
  const abcNoInline = abc.replace(/\[Q:[^\]]+\]/g, (m) => ' '.repeat(m.length));
  const [tune] = abcjs.parseOnly(abcNoInline);
  const rawAudio = tune.setUpAudio({ chordsOff: true });
  const secPerUnit = tune.millisecondsPerMeasure(rawAudio.tempo) / 1000 / tune.getBarLength();
  // Synthetic measure-start and mid-bar events at exact unwarped positions (u = 0, 1, 1.5, 2, 2.5, 3).
  tune.setTiming = () => [0, 1, 1.5, 2, 2.5, 3].map((u) => ({
    type: 'event',
    milliseconds: u * secPerUnit * 1000,
    measureNumber: Math.floor(u),
    measureStart: u % 1 === 0,
  }));

  globalThis.ABCJS = abcjs;
  try {
    const timeline = scoreTimeline(tune, { abcSource: abc });
    // Bar 0 (Q=60): 4s; Bar 1 first half (Q=60): 2s, second half (Q=120): 1s; Bar 2 (Q=240): 1s -> total 8s.
    assert.ok(Math.abs(timeline.duration - 8) < 1e-3, `expected 8s, got ${timeline.duration}`);
    const expectedTimes = [0, 4, 6, 7, 7.5, 8];
    expectedTimes.forEach((expected, i) => {
      assert.ok(Math.abs(timeline.events[i].time - expected) < 1e-3, `event ${i}: expected ${expected}s, got ${timeline.events[i].time}s`);
      assert.ok(Math.abs(timeline.events[i].milliseconds - expected * 1000) < 1);
    });
    // SoundFont sequence events must match timeline note onsets exactly.
    const seqScale = timeline.audio.millisecondsPerMeasure / 1000 / timeline.audio.barLength;
    const seqStarts = timeline.audio.sequence.tracks[0].filter((e) => e.cmd === 'note').map((e) => e.start * seqScale);
    const v0Notes = timeline.notes.filter((n) => n.voice === 0).map((n) => n.onsetSeconds);
    assert.deepEqual(
      seqStarts.map((t) => Math.round(t * 1000)),
      v0Notes.map((t) => Math.round(t * 1000)),
    );
    // Double-warping guard via WeakSet and inverse unwarpTime.
    const map = buildScoreTempoMap(abc, tune, { baseSecPerUnit: secPerUnit });
    const warped = new WeakSet();
    const ev = [{ time: 8, milliseconds: 8000 }];
    warpTimelineEvents(ev, map, warped);
    warpTimelineEvents(ev, map, warped);
    assert.ok(Math.abs(ev[0].time - 7) < 1e-3);
    assert.ok(Math.abs(map.unwarpTime(ev[0].time) - 8) < 1e-3);
  } finally {
    delete globalThis.ABCJS;
  }
});

test('scoreTimeline defaults missing Q: header to DEFAULT_TEMPO_BPM (92) in both 4/4 and 2/2', () => {
  assert.equal(DEFAULT_TEMPO_BPM, 92);
  for (const meter of ['4/4', '2/2']) {
    const [tune] = abcjs.parseOnly(`X:1\nM:${meter}\nL:1/4\nK:C\nC D E F |]`);
    tune.setTiming = () => [{ type: 'event', milliseconds: 0, measureNumber: 0, measureStart: true }];
    const timeline = scoreTimeline(tune);
    const expectedBarSeconds = (4 * 60) / 92;
    assert.ok(Math.abs(timeline.duration - expectedBarSeconds) < 1e-3, `${meter}: expected ${expectedBarSeconds}s, got ${timeline.duration}s`);
    assert.ok(Math.abs(timeline.audio.millisecondsPerMeasure - expectedBarSeconds * 1000) < 1);
  }
});

test('normalizeVelocity and computePianoSlotGains keep treble balanced with bass', () => {
  assert.equal(normalizeVelocity(0), 62);
  assert.equal(normalizeVelocity(127), 110);
  assert.equal(normalizeVelocity(undefined), 90);
  assert.ok(normalizeVelocity(35) >= 74 && normalizeVelocity(35) < normalizeVelocity(60));

  // Mock 30-slot buffer where bass slots (0..9) are 4x louder than treble slots (20..29).
  const sr = 1000;
  const total = 30 * 5 * sr;
  const samples = new Float32Array(total);
  for (let slot = 0; slot < 30; slot += 1) {
    const amp = slot < 10 ? 0.4 : slot < 20 ? 0.2 : 0.1;
    const base = slot * 5 * sr;
    for (let i = 0; i < 400; i += 1) samples[base + i] = amp;
  }
  const gains = computePianoSlotGains({ sampleRate: sr, getChannelData: () => samples });
  assert.ok(gains[25] > gains[2], `expected treble gain (${gains[25]}) > bass gain (${gains[2]})`);
  assert.ok(gains.every((g) => g >= 0.6 && g <= 2.8));

  const fallbackGains = computePianoSlotGains({ duration: 150 });
  assert.equal(fallbackGains[0], 1);
  assert.equal(fallbackGains[29], 1);
});
