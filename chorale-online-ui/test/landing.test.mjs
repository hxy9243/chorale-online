import assert from 'node:assert/strict';
import test from 'node:test';
import catalog from '../public/catalog.json' with { type: 'json' };
import { collections } from '../public/collections.mjs';
import { browseRecords, discoveryResponse } from '../public/discovery-search.mjs';

test('editorial collections reference real reviewed editions and unique playable archive selections', () => {
  assert.deepEqual(collections.map(({ id }) => id), ['bach', 'schubert', 'mozart', 'beethoven', 'debussy']);
  assert.deepEqual(collections.map(({ pieces }) => pieces.length), [8, 8, 5, 7, 6]);
  const seenScores = new Set();
  const seenArchive = new Set();
  for (const { composer, pieces } of collections) {
    for (const piece of pieces) {
      assert.ok(piece.score || piece.openmusic, `Collection entry "${piece.title}" must resolve to a reviewed score or archive ID`);
      if (piece.score) {
        const reviewed = catalog.find(({ id }) => id === piece.score);
        assert.ok(reviewed, `Missing catalog.json score "${piece.score}"`);
        assert.equal(reviewed.composer, piece.composer ?? composer);
        assert.ok(!seenScores.has(piece.score));
        seenScores.add(piece.score);
      }
      if (piece.openmusic) {
        assert.match(piece.openmusic, /^[a-f0-9]{32}$/);
        assert.ok(!seenArchive.has(piece.openmusic));
        seenArchive.add(piece.openmusic);
      }
    }
  }
  // Every reviewed excerpt in catalog.json should be featured in a curated collection.
  for (const entry of catalog) {
    assert.ok(seenScores.has(entry.id), `Reviewed score "${entry.id}" missing from curated collections`);
  }
});

test('portable search combines facets and distinguishes a piano part from solo piano', () => {
  const records = [
    { id: 'solo', title: 'Nocturne', composer: 'Frédéric Chopin', instruments: 'Grand Piano', era: 'Romantic' },
    { id: 'duet', title: 'Nocturne', composer: 'Frédéric Chopin', instruments: 'Flute; Piano', era: 'Romantic' },
    { id: 'waltz', title: 'Valse', composer: 'Frédéric Chopin', instruments: 'Piano', era: 'Romantic' },
    { id: 'unknown', title: 'Nocturne', composer: 'Frédéric Chopin' },
  ];
  const params = new URLSearchParams('q=frederic&instrument=Piano&form=Nocturne&era=Romantic');
  assert.deepEqual(browseRecords(records, params).results.map(({ id }) => id), ['solo', 'duet']);
  params.set('instrument', 'Solo piano');
  const result = browseRecords(records, params);
  assert.deepEqual(result.results.map(({ id }) => id), ['solo']);
  assert.equal(result.facets.instrument.find(({ label }) => label === 'Piano').count, 2);
  params.append('form', 'Waltz');
  assert.equal(browseRecords(records, params).matches, 2);
});

test('reviewed editions appear on the first page alongside an archive and in offline filtered search', () => {
  const params = new URLSearchParams('instrument=Piano&form=Prelude');
  const offline = discoveryResponse(catalog, params);
  assert.equal(offline.source, 'curated');
  assert.deepEqual(offline.results.map(({ id }) => id), ['bach-bwv846']);
  assert.equal(offline.results[0].annotations, undefined);
  const archive = { info: { source: 'openmusic' }, results: [], matches: 60, facets: {} };
  const combined = discoveryResponse(catalog, params, archive);
  assert.equal(combined.matches, 60);
  assert.equal(combined.reviewedMatches, 1);
  assert.equal(combined.reviewed[0].id, 'bach-bwv846');
  params.set('page', '2');
  assert.deepEqual(discoveryResponse(catalog, params, archive).reviewed, []);
});
