import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';
import catalog from '../public/catalog.json' with { type: 'json' };
import { collections } from '../public/collections.mjs';
import { browseRecords, discoveryResponse } from '../public/discovery-search.mjs';
import { MAX_EXPANDED_SCORES, initLanding, visibleCollectionPieces } from '../public/landing.mjs';
import { extractThumbnailAbc, thumbnailUrlFor } from '../public/score-thumbnail.mjs';

test('editorial collections reference real reviewed editions and unique playable archive selections', () => {
  assert.deepEqual(collections.map(({ id }) => id), ['bach', 'chopin', 'schubert', 'mozart', 'beethoven', 'debussy']);
  assert.deepEqual(collections.map(({ pieces }) => pieces.length), [10, 8, 8, 8, 10, 8]);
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

test('visibleCollectionPieces caps expanded editions at 20 scores', () => {
  assert.equal(MAX_EXPANDED_SCORES, 20);
  const small = Array.from({ length: 8 }, (_, i) => ({ title: `Piece ${i}` }));
  assert.deepEqual(visibleCollectionPieces(small), { visible: small, total: 8, capped: false });
  const large = Array.from({ length: 34 }, (_, i) => ({ title: `Piece ${i}` }));
  const result = visibleCollectionPieces(large);
  assert.equal(result.visible.length, 20);
  assert.equal(result.total, 34);
  assert.equal(result.capped, true);
});

test('thumbnail helper builds safe URLs and trims opening bars cleanly', async () => {
  assert.equal(thumbnailUrlFor({ scoreId: 'bach-bwv846' }), '/scores/bach-bwv846.abc');
  assert.equal(thumbnailUrlFor({ archiveId: 'abc123', available: true }), '/api/archive/abc123/abc');
  assert.equal(thumbnailUrlFor({ archiveId: 'abc123' }), '/api/archive/abc123/abc');
  assert.equal(thumbnailUrlFor({ archiveId: 'abc123', available: false }), null);

  const bwv846 = await readFile(new URL('../public/scores/bach-bwv846.abc', import.meta.url), 'utf8');
  const excerpt = extractThumbnailAbc(bwv846);
  assert.match(excerpt, /^X:1$/m);
  assert.match(excerpt, /^K:C$/m);
  assert.doesNotMatch(excerpt, /^T:/m);
  assert.doesNotMatch(excerpt, /^N:/m);
  assert.match(excerpt, /\[V:R\]/);
  assert.match(excerpt, /\[V:B\]/);
  assert.doesNotMatch(excerpt, /\[V:M\]/);

  const ode = await readFile(new URL('../public/scores/beethoven-op125.abc', import.meta.url), 'utf8');
  const odeExcerpt = extractThumbnailAbc(ode);
  assert.match(odeExcerpt, /^K:D clef=bass$/m);
  assert.equal((odeExcerpt.match(/\|/g) ?? []).length, 3);
});

test('clicking an edition card expands inline with aria-expanded and thumbnails without navigating', async () => {
  const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
  const dom = new JSDOM(html, { url: 'http://localhost:4178/' });
  const prevDocument = globalThis.document;
  const prevWindow = globalThis.window;
  const prevPreview = globalThis.choralePreview;
  globalThis.document = dom.window.document;
  globalThis.window = dom.window;
  globalThis.choralePreview = {
    catalog,
    scores: { 'bach-bwv846': 'X:1\nM:4/4\nL:1/4\nK:C\nC D E F | G A B c |' },
    archive: { info: null, records: [] },
  };
  let navigated = 0;
  try {
    initLanding(
      (page, opts = {}) => `/${page}${opts.score ? `?score=${opts.score}` : ''}`,
      () => { navigated++; },
    );
    const card = dom.window.document.querySelector('#featuredCards button.collection-card[data-composer="bach"]');
    const panel = dom.window.document.getElementById('featuredCollectionPanel');
    assert.ok(card, 'Edition card should be a button');
    assert.equal(card.getAttribute('aria-expanded'), 'false');
    assert.equal(panel.hidden, true);

    card.click();
    assert.equal(navigated, 0);
    assert.equal(card.getAttribute('aria-expanded'), 'true');
    assert.equal(panel.hidden, false);
    const rows = panel.querySelectorAll('.discover-score-row');
    assert.equal(rows.length, 10);
    assert.equal(panel.querySelectorAll('.score-thumb').length, 10);
    const studioLink = rows[0].querySelector('a');
    assert.equal(studioLink.getAttribute('href'), '/studio?score=bach-bwv846');
    assert.equal(studioLink.target, '_blank');
    assert.equal(studioLink.rel, 'noopener');
    const searchLink = [...panel.querySelectorAll('a')].find((link) => link.textContent === 'Find editions');
    assert.ok(searchLink);
    assert.equal(searchLink.target, '');
    assert.equal(dom.window.location.pathname, '/');

    // Clicking again collapses inline.
    card.click();
    assert.equal(card.getAttribute('aria-expanded'), 'false');
    assert.equal(panel.hidden, true);
  } finally {
    globalThis.document = prevDocument;
    globalThis.window = prevWindow;
    globalThis.choralePreview = prevPreview;
    dom.window.close();
  }
});
