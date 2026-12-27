import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { alignMeasureSources, applyMeasureEdit, measureSource } from '../public/studio.mjs';
import {
  clipHighlight, installMeasureHitAreas, resolveClickedMeasure,
  resolveMeasureFromClientXY, updateMeasureHitAreaSelection,
} from '../public/score-highlight.mjs';

const sandbox = { console };
const abcjsSource = readFileSync(new URL('../public/vendor/abcjs.js', import.meta.url), 'utf8');
vm.runInNewContext(abcjsSource, sandbox);

test('Studio maps pickup and named voices back to the editable ABC source', () => {
  const abc = 'X:1\nM:4/4\nL:1/4\n%%score (R L)\nV:R\nV:L\nK:C\n'
    + '[V:R] C | D4 |\n\n[V:L] z | E4 |\n';
  const model = measureSource(abc, sandbox.ABCJS.parseOnly);
  assert.equal(model.firstMeasure, 0);
  assert.equal(model.voices, 2);
  assert.deepEqual(model.measures.map(({ number }) => number), [0, 1]);

  const pickup = model.measures[0].voices.get('R');
  const bass = model.measures[1].voices.get('L');
  assert.match(abc.slice(pickup.start, pickup.end), /C\s*\|/);
  assert.match(abc.slice(bass.start, bass.end), /E4\s*\|/);
  assert.deepEqual([...model.measures[1].voices.keys()], ['R', 'L']);
});

test('measure highlights stay inside the view box of a later system', () => {
  assert.deepEqual(clipHighlight({ x: -2, y: 168, width: 85, height: 185 },
    { x: 0, y: 168, width: 650, height: 179 }),
  { x: 0, y: 168, width: 83, height: 179 });
  assert.equal(clipHighlight({ x: 8, y: 0, width: 50, height: 60 },
    { x: 0, y: 168, width: 650, height: 179 }), null);
});

test('resolveClickedMeasure prefers rendered bar class and maps through measureMapping', () => {
  const mapping = { firstMeasureNumber: 0, barToMeasure: [0, 1, 2, 2, 3] };
  assert.equal(resolveClickedMeasure({ measureNumber: 9 }, 'abcjs-note abcjs-mm3', { measure: 9 }, mapping), 2);
  assert.equal(resolveClickedMeasure({}, 'abcjs-staff', { measure: 4 }, mapping), 3);
  assert.equal(resolveClickedMeasure({ measureNumber: 1 }, 'abcjs-staff', undefined, mapping), 1);
  assert.equal(resolveClickedMeasure({}, 'abcjs-staff', undefined, mapping), null);
});

test('hit area helpers handle hidden notation, point resolution, and selection state', () => {
  const removed = [];
  const hiddenNotation = {
    querySelectorAll: () => [{ remove: () => removed.push(true) }],
    getClientRects: () => [],
  };
  assert.equal(installMeasureHitAreas(hiddenNotation, null, () => {}), false);
  assert.equal(removed.length, 1);

  const attrs = new Map();
  const hitArea = {
    dataset: { measure: '3' },
    getBoundingClientRect: () => ({ left: 10, right: 90, top: 20, bottom: 80 }),
    setAttribute: (name, value) => attrs.set(name, value),
  };
  const notation = { querySelectorAll: () => [hitArea] };
  assert.equal(resolveMeasureFromClientXY(notation, 50, 40), 3);
  assert.equal(resolveMeasureFromClientXY(notation, 5, 40), null);

  updateMeasureHitAreaSelection(notation, 3);
  assert.equal(attrs.get('aria-pressed'), 'true');
  updateMeasureHitAreaSelection(notation, null);
  assert.equal(attrs.get('aria-pressed'), 'false');
});

test('video export strips interactive measure hit areas from cloned SVG', () => {
  const videoSource = readFileSync(new URL('../public/video.mjs', import.meta.url), 'utf8');
  assert.match(videoSource, /querySelectorAll\('\.score-cursor,\.measure-selected,\.abcjs-measure-hit-area'\)/);
});

test('alignMeasureSources aligns voices by beat onset and separates closing barlines', () => {
  const abc = 'X:1\nM:4/4\nL:1/4\n%%score (R L)\nV:R\nV:L\nK:C\n'
    + '[V:R] C2 D2 |\n\n[V:L] E F G A |\n';
  const model = measureSource(abc, sandbox.ABCJS.parseOnly);
  const cells = [...model.measures[0].voices.values()];
  const { onsets, sources } = alignMeasureSources(cells);
  assert.deepEqual(onsets, [0, 1, 2, 3]);
  const r = sources.get('R:1');
  const l = sources.get('L:1');
  assert.equal(r.barline, '|');
  assert.equal(l.barline, '|');
  assert.equal(r.columns[0].trim(), 'C2');
  assert.equal(r.columns[1].trim(), '');
  assert.equal(r.columns[2].trim(), 'D2');
  assert.deepEqual(l.columns.map((c) => c.trim()), ['E', 'F', 'G', 'A']);

  const edited = applyMeasureEdit(abc, cells[0], 'G2 A2 |');
  assert.match(edited, /\[V:R\] G2 A2 \|/);
  assert.match(edited, /\[V:L\] E F G A \|/);
});
