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
    assert.equal(await (await getResource('/scores/bach-bwv846.abc')).text(), 'X:1');
    assert.equal((await getResource('/scores/unknown.abc')).status, 404);

    delete globalThis.choralePreview.archive;
    const fallbackSearch = await (await getResource('/api/search?q=prelude')).json();
    assert.equal(fallbackSearch.source, 'curated');
    assert.deepEqual(fallbackSearch.results.map(({ id }) => id), ['bach-bwv846']);
    const fallbackShuffle = await (await getResource('/api/archive/shuffle')).json();
    assert.equal(fallbackShuffle.source, 'curated');
    assert.deepEqual(fallbackShuffle.results.map(({ id }) => id), ['bach-bwv846']);
  } finally { delete globalThis.choralePreview; }
});
