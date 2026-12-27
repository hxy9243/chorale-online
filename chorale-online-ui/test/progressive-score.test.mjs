import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';

function makeMultiVoiceAbc(systems = 20, { includeStateChange = false } = {}) {
  const header = [
    'X:1',
    'T:Test Quartet',
    '%%score [ 1 2 ]',
    'L:1/4',
    'Q:1/4=120',
    'M:4/4',
    'I:linebreak $',
    'K:C',
    'V:1 treble nm="Violin 1"',
    'V:2 bass nm="Cello"',
  ];
  const v1 = ['V:1'];
  const v2 = ['V:2'];
  for (let i = 0; i < systems; i += 1) {
    const barEnd = (i + 1) * 4;
    if (includeStateChange && i === 4) {
      v1.push(`[K:G][M:3/4] G A B | c d e | f g a | b c' d' | %${barEnd}`);
      v2.push(`[K:G][M:3/4][K:tenor] G, A, B, | C D E | F G A | B c d | %${barEnd}`);
    } else {
      v1.push(`C D E F | G A B c | c B A G | F E D C | %${barEnd}`);
      v2.push(`C, D, E, F, | G, A, B, C | C B, A, G, | F, E, D, C, | %${barEnd}`);
    }
  }
  return [...header, ...v1, ...v2].join('\n');
}

function setupJsdom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="vp"><div id="n"></div></div></body></html>');
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.HTMLElement = dom.window.HTMLElement;
  globalThis.SVGElement = dom.window.SVGElement;
  globalThis.DOMParser = dom.window.DOMParser;
  globalThis.getComputedStyle = dom.window.getComputedStyle;
  dom.window.SVGElement.prototype.getBBox = function getBBox() {
    return { x: 0, y: 0, width: 690, height: 180 };
  };
  if (!globalThis.ABCJS) {
    const abcjsPath = resolve(import.meta.dirname, '../public/vendor/abcjs.js');
    vm.runInThisContext(readFileSync(abcjsPath, 'utf8'));
  }
  return dom;
}

const dom = setupJsdom();
const { mountProgressiveScore, splitAbcIntoSystemChunks } = await import('../public/progressive-score.mjs');

test('splitAbcIntoSystemChunks skips short scores and scores with lyrics', () => {
  assert.equal(splitAbcIntoSystemChunks(makeMultiVoiceAbc(6)), null);
  const withLyrics = `${makeMultiVoiceAbc(20)}\nw: hello world`;
  assert.equal(splitAbcIntoSystemChunks(withLyrics, { minChars: 100 }), null);
});

test('splitAbcIntoSystemChunks preserves voice state and %%measurenb across chunks', () => {
  const abc = makeMultiVoiceAbc(20, { includeStateChange: true });
  const split = splitAbcIntoSystemChunks(abc, {
    systemsPerChunk: 4,
    minSystemsForProgressive: 8,
    minChars: 100,
  });
  assert.ok(split);
  assert.equal(split.totalSystems, 20);
  assert.equal(split.totalMeasures, 80);
  assert.equal(split.chunks.length, 5);

  // Chunk 0 keeps Q: and starts at bar 0.
  assert.equal(split.chunks[0].barOffset, 0);
  assert.equal(split.chunks[0].barEnd, 16);
  assert.match(split.chunks[0].abc, /^Q:1\/4=120$/m);
  assert.match(split.chunks[0].abc, /^%%measurenb 1$/m);

  // Chunk 2 (systems 8..11) inherits [K:G], [M:3/4], and [K:tenor] on V:2, and omits Q:.
  assert.equal(split.chunks[2].barOffset, 32);
  assert.equal(split.chunks[2].barEnd, 48);
  assert.doesNotMatch(split.chunks[2].abc, /^Q:/m);
  assert.match(split.chunks[2].abc, /^%%measurenb 33$/m);
  assert.match(split.chunks[2].abc, /V:1\n\[K:G\]\[M:3\/4\]/);
  assert.match(split.chunks[2].abc, /V:2\n\[K:G\]\[K:tenor\]\[M:3\/4\]/);
});

test('mountProgressiveScore renders initial chunks eagerly and lazy-renders target measures', () => {
  const container = dom.window.document.getElementById('n');
  const viewport = dom.window.document.getElementById('vp');
  const abc = makeMultiVoiceAbc(20);
  const renderedChunks = [];

  const prog = mountProgressiveScore(container, abc, {
    viewport,
    systemsPerChunk: 4,
    initialChunks: 2,
    minSystemsForProgressive: 8,
    minChars: 100,
    renderOptions: {
      add_classes: true,
      oneSvgPerLine: true,
      responsive: 'resize',
      staffwidth: 690,
    },
    onChunkRendered(chunk) {
      renderedChunks.push(chunk.index);
    },
  });

  assert.ok(prog);
  assert.equal(prog.chunks.length, 5);
  assert.equal(prog.renderedCount, 2);
  assert.deepEqual(renderedChunks, [0, 1]);
  assert.equal(prog.timeline.lastMeasure, 80);
  assert.ok(prog.timeline.notes.length > 0);
  assert.equal(prog.chunks[4].rendered, false);
  assert.ok(prog.chunks[4].el.classList.contains('score-system-placeholder'));

  // Lazy-render bar 65 (chunk 4, bars 64..80) on demand.
  const ok = prog.ensureBarRendered(65);
  assert.equal(ok, true);
  assert.equal(prog.renderedCount, 3);
  assert.equal(prog.chunks[4].rendered, true);
  assert.equal(prog.chunks[4].el.classList.contains('score-system-placeholder'), false);

  const mmValues = [...prog.chunks[4].el.querySelectorAll('[class*="abcjs-mm"]')]
    .flatMap((el) => [...el.classList]
      .filter((c) => /^abcjs-mm\d+$/.test(c))
      .map((c) => Number(c.slice(8))));
  assert.ok(mmValues.length > 0);
  assert.equal(Math.min(...mmValues), 64);
  assert.equal(Math.max(...mmValues), 79);

  prog.disconnect();
});

test('mountProgressiveScore honors chordsOff and rebuilds timeline with chords toggled', () => {
  const dom = new JSDOM('<!doctype html><html><body><div id="vp"><div id="c"></div></div></body></html>');
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.HTMLElement = dom.window.HTMLElement;
  globalThis.SVGElement = dom.window.SVGElement;
  globalThis.Element = dom.window.Element;
  dom.window.SVGElement.prototype.getBBox = () => ({ x: 0, y: 0, width: 10, height: 10 });
  dom.window.SVGElement.prototype.getComputedTextLength = () => 10;

  const v1 = Array.from({ length: 16 }, (_, s) => {
    const start = s * 4 + 1;
    return `"C" C4 | "G" D4 | "Am" E4 | "F" F4 | %${start + 3}`;
  }).join('\n');
  const v2 = Array.from({ length: 16 }, (_, s) => {
    const start = s * 4 + 1;
    return `C,4 | G,4 | A,4 | F,4 | %${start + 3}`;
  }).join('\n');
  const abc = [
    'X:1', 'M:4/4', 'L:1/4', 'Q:1/4=120', '%%score { 1 | 2 }', 'K:C',
    'V:1 treble', 'V:2 bass',
    'V:1', v1, 'V:2', v2,
  ].join('\n');

  const container = dom.window.document.getElementById('c');
  const viewport = dom.window.document.getElementById('vp');
  const progOff = mountProgressiveScore(container, abc, {
    viewport,
    systemsPerChunk: 4,
    initialChunks: 1,
    minSystemsForProgressive: 8,
    minChars: 100,
    chordsOff: true,
    renderOptions: { add_classes: true, oneSvgPerLine: true, staffwidth: 690 },
  });
  assert.ok(progOff);
  const offCount = progOff.timeline.notes.length;
  const onTimeline = progOff.rebuildTimeline({ chordsOff: false });
  assert.ok(onTimeline.notes.length > offCount, `expected chord accompaniment notes (${onTimeline.notes.length} > ${offCount})`);
  assert.equal(onTimeline.lastMeasure, progOff.timeline.lastMeasure);
  progOff.disconnect();
});

test('mountProgressiveScore stays synced with full timeline across inline tempos, hairpins, and tuplets', () => {
  const dom = new JSDOM('<!doctype html><html><body><div id="vp"><div id="c"></div></div></body></html>');
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.HTMLElement = dom.window.HTMLElement;
  globalThis.SVGElement = dom.window.SVGElement;
  globalThis.Element = dom.window.Element;
  dom.window.SVGElement.prototype.getBBox = () => ({ x: 0, y: 0, width: 10, height: 10 });
  dom.window.SVGElement.prototype.getComputedTextLength = () => 10;

  const v1 = Array.from({ length: 16 }, (_, s) => {
    const start = s * 4 + 1;
    const tempo = s === 2 ? '[Q:1/4=240]' : s === 5 ? '[Q:1/4=60]' : '';
    return `${tempo}!>(! (3C D E F G | C4 | D4 | E4!>)! | %${start + 3}`;
  }).join('\n');
  const v2 = Array.from({ length: 16 }, (_, s) => {
    const start = s * 4 + 1;
    return `C,4 | C,4 | D,4 | E,4 | %${start + 3}`;
  }).join('\n');
  const abc = [
    'X:1', 'M:4/4', 'L:1/4', 'Q:1/4=120', '%%score { 1 | 2 }', 'K:C',
    'V:1 treble', 'V:2 bass',
    'V:1', v1, 'V:2', v2,
  ].join('\n');

  const container = dom.window.document.getElementById('c');
  const viewport = dom.window.document.getElementById('vp');
  const prog = mountProgressiveScore(container, abc, {
    viewport,
    systemsPerChunk: 4,
    initialChunks: 4,
    minSystemsForProgressive: 8,
    minChars: 100,
    engravingOptions: { preserveInlineTempo: true },
    renderOptions: { add_classes: true, oneSvgPerLine: true, staffwidth: 690 },
  });
  assert.ok(prog);
  // 16 systems * 4 bars * 2s/bar = 128s at constant header tempo 120 bpm.
  assert.ok(Math.abs(prog.timeline.duration - 128) < 0.05, `expected ~128s, got ${prog.timeline.duration}`);
  assert.equal(prog.timeline.measures.length, 64);
  for (let i = 0; i < prog.timeline.measures.length; i++) {
    const m = prog.timeline.measures[i];
    const expected = m.measureNumber * 2;
    assert.ok(Math.abs(m.time - expected) < 0.05, `measure ${m.measureNumber}: expected ${expected}s, got ${m.time}s`);
  }
  prog.disconnect();
});
