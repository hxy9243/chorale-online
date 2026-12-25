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
    assert.deepEqual(search.results.map(({ id }) => id), ['bach-bwv846']);
    const discovery = await (await getResource('/api/discovery')).json();
    assert.deepEqual(discovery.results.map(({ id }) => id), ['bach-bwv846']);
    assert.equal(await (await getResource('/scores/bach-bwv846.abc')).text(), 'X:1');
    assert.equal((await getResource('/scores/unknown.abc')).status, 404);
  } finally { delete globalThis.choralePreview; }
});
