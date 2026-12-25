import assert from 'node:assert/strict';
import test from 'node:test';
import { getResource } from '../public/preview.mjs';

test('offline preview uses embedded metadata and scores, with no requests', async () => {
  globalThis.choralePreview = {
    catalog: [{ id: 'bach-bwv846', title: 'Prélude', composer: 'Bach' }],
    scores: { 'bach-bwv846': 'X:1' },
    archive: { info: { source: 'openmusic', count: 1 }, records: [
      ['abc', 'Prélude', 'Bach', 'Piano', '1722', 'C', 'unknown'],
    ] },
  };
  try {
    const archive = await (await getResource('/api/archive?q=prel+bac')).json();
    assert.equal(archive.matches, 1);
    assert.deepEqual(archive.results[0], {
      id: 'abc', title: 'Prélude', composer: 'Bach', instruments: 'Piano',
      year: '1722', musical_key: 'C', license_conflict: 'unknown',
    });
    const search = await (await getResource('/api/search?q=prelude')).json();
    assert.equal(search.source, 'archive');
    assert.deepEqual(search.results.map(({ id }) => id), ['abc']);
    const discovery = await (await getResource('/api/discovery')).json();
    assert.equal(discovery.source, 'archive');
    assert.deepEqual(discovery.results.map(({ id }) => id), ['abc']);
    const shuffled = await (await getResource('/api/archive/shuffle?limit=1')).json();
    assert.equal(shuffled.source, 'archive');
    assert.deepEqual(shuffled.results.map(({ id }) => id), ['abc']);
    const fetched = await (await getResource('/api/archive/abc')).json();
    assert.equal(fetched.result.id, 'abc');
    assert.equal((await getResource('/api/archive/missing')).status, 404);
    assert.equal((await getResource('/api/archive/a/b')).status, 404);
    assert.equal((await getResource('/api/archive/%E0%A4%A')).status, 400);
    assert.equal(await (await getResource('/scores/bach-bwv846.abc')).text(), 'X:1');
    assert.equal((await getResource('/scores/unknown.abc')).status, 404);

    // Replacing records must invalidate the WeakMap index cache.
    globalThis.choralePreview.archive = {
      info: { source: 'openmusic', count: 30 },
      records: Array.from({ length: 30 }, (_, i) => [
        `r-${i}`, `Etude ${i}`, 'Chopin', 'Piano', '1830', 'C major', 'unknown',
      ]),
    };
    const page2 = await (await getResource('/api/search?q=chopin&page=2')).json();
    assert.equal(page2.page, 2);
    assert.equal(page2.matches, 30);
    assert.equal(page2.results.length, 5);

    delete globalThis.choralePreview.archive;
    const fallbackSearch = await (await getResource('/api/search?q=prelude')).json();
    assert.equal(fallbackSearch.source, 'curated');
    assert.deepEqual(fallbackSearch.results.map(({ id }) => id), ['bach-bwv846']);
    const fallbackShuffle = await (await getResource('/api/archive/shuffle')).json();
    assert.equal(fallbackShuffle.source, 'curated');
    assert.deepEqual(fallbackShuffle.results.map(({ id }) => id), ['bach-bwv846']);
    assert.equal((await getResource('/api/archive/abc')).status, 404);
  } finally { delete globalThis.choralePreview; }
});
