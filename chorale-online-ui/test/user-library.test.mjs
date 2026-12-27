import assert from 'node:assert/strict';
import test from 'node:test';
import {
  bookmarkedScores, bookmarkedScoreTimes, findArchiveRecord, findDraft, mergeLibraryItems,
  moveLibraryOrder, newDraft, removeArchiveRecord, removeLibraryDraft, saveArchiveRecord, saveDraft,
  saveLibraryOrder, savedArchiveRecords, savedDrafts, savedLibraryOrder, setBookmarked,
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

test('removing a draft from the library also removes its saved source entry', () => {
  globalThis.localStorage = mockStorage();
  try {
    const reviewed = newDraft({ score: 'bach-bwv846' });
    const archived = { ...newDraft(), archive: 'archive-1' };
    const unrelated = newDraft();
    for (const draft of [reviewed, archived, unrelated]) saveDraft(draft);
    setBookmarked(reviewed.score, true);
    saveArchiveRecord({ id: archived.archive, title: 'Saved archive score' });
    saveArchiveRecord({ id: 'archive-2', title: 'Other archive score' });

    assert.equal(removeLibraryDraft(reviewed.id), true);
    assert.equal(removeLibraryDraft(archived.id), true);
    assert.deepEqual(bookmarkedScores(), []);
    assert.deepEqual(savedDrafts(), [unrelated]);
    assert.deepEqual(savedArchiveRecords().map(({ id }) => id), ['archive-2']);
  } finally {
    delete globalThis.localStorage;
  }
});

test('mergeLibraryItems deduplicates, sorts newest first by default, and respects custom drag order', () => {
  globalThis.localStorage = mockStorage();
  try {
    const drafts = [
      { id: 'score-s1', score: 's1', abc: 'T:Catalog Draft', updated: 200 },
      { id: 'd2', score: null, archive: 'a1', abc: 'T:Archive Draft', updated: 300 },
      { id: 'd3', score: null, abc: 'T:Custom Draft', updated: 100 },
    ];
    const bookmarks = [
      { id: 's1', title: 'Should be deduplicated' },
      { id: 's2', title: 'Bookmark only' },
    ];
    const archives = [
      { id: 'a1', title: 'Should be deduplicated', savedAt: 500 },
      { id: 'a2', title: 'Archive only', savedAt: 250 },
    ];

    const defaultMerged = mergeLibraryItems({ drafts, bookmarks, archives });
    assert.deepEqual(
      defaultMerged.map((item) => item.key),
      ['draft:d2', 'archive:a2', 'draft:score-s1', 'draft:d3', 'score:s2'],
    );

    const moved = moveLibraryOrder(defaultMerged.map((item) => item.key), 'draft:d3', 'draft:d2', 'before');
    assert.equal(saveLibraryOrder(moved), true);
    assert.deepEqual(savedLibraryOrder(), moved);

    const reordered = mergeLibraryItems({ drafts, bookmarks, archives, order: savedLibraryOrder() });
    assert.deepEqual(
      reordered.map((item) => item.key),
      ['draft:d3', 'draft:d2', 'archive:a2', 'draft:score-s1', 'score:s2'],
    );

    // Newly imported item not yet in saved order appears at the top
    const withNew = mergeLibraryItems({
      drafts: [...drafts, { id: 'd4', abc: 'T:Brand New Import', updated: 999 }],
      bookmarks,
      archives,
      order: savedLibraryOrder(),
    });
    assert.equal(withNew[0].key, 'draft:d4');

    // Converting a positioned bookmark into a draft preserves its custom order slot
    const bookmarkFirstOrder = ['draft:d2', 'score:s2', 'draft:score-s1'];
    const openedBookmark = mergeLibraryItems({
      drafts: [...drafts, { id: 'score-s2', score: 's2', abc: 'T:Opened Bookmark', updated: 2000 }],
      bookmarks,
      archives,
      order: bookmarkFirstOrder,
    });
    assert.deepEqual(
      openedBookmark.slice(0, 4).map((item) => item.key),
      ['archive:a2', 'draft:d3', 'draft:d2', 'draft:score-s2'],
    );

    // Newly set bookmarks record a timestamp for newest-first sorting
    setBookmarked('new-bm', true);
    const times = bookmarkedScoreTimes();
    assert.ok(times.get('new-bm') > 1);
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
