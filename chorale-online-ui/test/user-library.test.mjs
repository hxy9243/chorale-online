import assert from 'node:assert/strict';
import test from 'node:test';
import {
  bookmarkedScores, findArchiveRecord, findDraft, newDraft, removeArchiveRecord, saveArchiveRecord,
  saveDraft, savedArchiveRecords, setBookmarked,
} from '../public/user-library.mjs';
import { archiveSource, notationSource, sourceUrl } from '../public/score-source.mjs';

function mockStorage() {
  const store = new Map();
  return new Proxy({
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key),
    clear: () => store.clear(),
  }, {
    ownKeys: () => [...store.keys()],
    getOwnPropertyDescriptor: (_, key) => store.has(key)
      ? { enumerable: true, configurable: true, value: store.get(key) } : undefined,
  });
}

test('saved archive records and bookmarks persist in browser storage', () => {
  globalThis.localStorage = mockStorage();
  try {
    assert.deepEqual(savedArchiveRecords(), []);
    assert.equal(saveArchiveRecord({ id: 'a1', title: 'Nocturne Op. 9 No. 2', composer: 'Chopin' }), true);
    assert.equal(saveArchiveRecord({ id: 'a2', title: 'Prelude in C', composer: 'Bach' }), true);
    assert.equal(saveArchiveRecord({ title: 'Missing ID' }), false);

    assert.equal(findArchiveRecord('a1')?.composer, 'Chopin');
    assert.equal(findArchiveRecord('missing'), null);
    assert.equal(savedArchiveRecords().length, 2);

    assert.equal(removeArchiveRecord('a1'), true);
    assert.equal(findArchiveRecord('a1'), null);
    assert.deepEqual(savedArchiveRecords().map(({ id }) => id), ['a2']);

    assert.equal(setBookmarked('bach-bwv846', true), true);
    assert.deepEqual(bookmarkedScores(), ['bach-bwv846']);

    // Verify lineage fields persist and legacy records without lineage still load cleanly.
    const withLineage = {
      id: 'lieder-1',
      title: 'Erlkönig',
      composer: 'Franz Schubert',
      source: 'openscore-lieder',
      license: 'CC0-1.0',
      source_url: 'https://github.com/OpenScore/Lieder',
      source_ref: 'abcdef1234567890',
      source_path: 'scores/Schubert/Erlkoenig/lc123.mxl',
      license_url: 'https://creativecommons.org/publicdomain/zero/1.0/',
      attribution: 'OpenScore Lieder',
    };
    assert.equal(saveArchiveRecord(withLineage), true);
    const loaded = findArchiveRecord('lieder-1');
    assert.equal(loaded?.source, 'openscore-lieder');
    assert.equal(loaded?.license, 'CC0-1.0');
    assert.equal(loaded?.source_ref, 'abcdef1234567890');
    assert.equal(loaded?.source_path, 'scores/Schubert/Erlkoenig/lc123.mxl');
    assert.equal(findArchiveRecord('a2')?.source, undefined);
  } finally {
    delete globalThis.localStorage;
  }
});

test('import attribution stays with a draft after its notation is edited', () => {
  globalThis.localStorage = mockStorage();
  try {
    const abc = 'X:1\nT:Imported\nS:https://example.org/edition\nK:C\nC4|';
    const draft = { ...newDraft(), abc, provenance: notationSource(abc, 'original.txt') };
    assert.equal(saveDraft(draft), true);
    const edited = { ...findDraft(draft.id), abc: 'X:1\nT:Edited\nK:C\nD4|' };
    assert.equal(saveDraft(edited), true);
    assert.deepEqual(findDraft(draft.id).provenance, {
      name: 'Local file', format: 'ABC text (.txt)', fileName: 'original.txt', url: 'https://example.org/edition',
    });
  } finally {
    delete globalThis.localStorage;
  }
});

test('archive attribution distinguishes dataset and original format and accepts only web links', () => {
  const record = { id: 'a1', attribution: { name: 'Example archive', url: 'file:///local/score.mxl' } };
  const provenance = archiveSource(record, { source: 'openmusic' });
  assert.deepEqual(provenance, { name: 'Example archive', archive: 'OpenMusic', recordId: 'a1' });
  assert.equal(archiveSource({ ...record, provenance }, null, true).format, 'Compressed MusicXML (.mxl)');
  assert.deepEqual(archiveSource({ id: 'l1', source: 'openscore-lieder', license: 'CC0-1.0' }, { source: 'mixed' }, true), {
    archive: 'OpenScore Lieder', archiveUrl: 'https://github.com/OpenScore/Lieder', recordId: 'l1',
    format: 'Compressed MusicXML (.mxl)', license: 'CC0-1.0',
  });
  assert.equal(sourceUrl('javascript:alert(1)'), undefined);
  assert.equal(sourceUrl('https://user:password@example.org/edition'), undefined);
});
