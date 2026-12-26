import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { measureSource } from '../public/studio.mjs';
import { clipHighlight } from '../public/score-highlight.mjs';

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
