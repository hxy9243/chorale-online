import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { archiveExpression, openArchive } from '../src/archive.mjs';
import { getResource } from '../public/preview.mjs';

test('queries treat punctuation and FTS operators as ordinary search input', () => {
  assert.equal(archiveExpression('-(Bach OR "Mozart"*)'), '"Bach"* AND "OR"* AND "Mozart"*');
  assert.equal(archiveExpression(')*'), '');
});

test('local search tolerates accents, paginates and has no file-delivery fields', () => {
  const dir = mkdtempSync(join(tmpdir(), 'chorale-online-'));
  try {
    const path = join(dir, 'archive.sqlite');
    const db = new DatabaseSync(path);
    db.exec(`
      CREATE TABLE details (source, count);
      INSERT INTO details VALUES ('pdmx', 27);
      CREATE TABLE score (id, title, composer, instruments, year, musical_key, license_conflict);
      CREATE VIRTUAL TABLE search USING fts5(title, composer, instruments, year, content='score', content_rowid='rowid',
        tokenize='unicode61 remove_diacritics 2');
    `);
    const insert = db.prepare("INSERT INTO score VALUES (?, 'Prélude', 'Bach', 'Piano', '1722', 'C', 'unknown')");
    for (let id = 1; id <= 27; id++) insert.run(id);
    db.exec("INSERT INTO search(search) VALUES ('rebuild')");
    db.close();
    const archive = openArchive(path);
    assert.equal(archive.info.count, 27);
    const first = archive.search('Bach prelude', 1);
    assert.equal(first.matches, 27);
    assert.equal(first.results.length, 25);
    assert.equal(archive.search('Bach prelude', 2).results.length, 2);
    assert.ok(!('path' in first.results[0]));
    assert.ok(!('url' in first.results[0]));
    assert.deepEqual(archive.search(')', 1), { results: [], matches: 0 });
    assert.equal(openArchive(join(dir, 'missing.sqlite')), null);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('offline preview uses embedded metadata and scores, with no requests', async () => {
  globalThis.choralePreview = {
    catalog: [{ id: 'bach-bwv846' }],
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
    assert.equal(await (await getResource('/scores/bach-bwv846.abc')).text(), 'X:1');
    assert.equal((await getResource('/scores/unknown.abc')).status, 404);
  } finally { delete globalThis.choralePreview; }
});
