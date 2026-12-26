import assert from 'node:assert/strict';
import test from 'node:test';
import {
  bookmarkedScores, bookmarkedScoreTimes, findArchiveRecord, mergeLibraryItems, moveLibraryOrder,
  removeArchiveRecord, saveArchiveRecord, savedArchiveRecords, saveLibraryOrder,
  savedLibraryOrder, setBookmarked,
} from '../public/user-library.mjs';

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
