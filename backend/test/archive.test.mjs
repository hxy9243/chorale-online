import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { archiveExpression, openArchive } from '../src/archive.mjs';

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
    for (let i = 1; i <= 27; i++) insert.run(`score-${i.toString(16).padStart(4, '0')}`);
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
    const shuffled = archive.random(5);
    assert.equal(shuffled.results.length, 5);
    assert.equal(new Set(shuffled.results.map(({ id }) => id)).size, 5);
    assert.ok(!('path' in shuffled.results[0]));
    assert.ok(!('url' in shuffled.results[0]));
    assert.equal(archive.random(0).results.length, 1);
    assert.equal(archive.random(999).results.length, 27);
    assert.equal(archive.get('score-0001').title, 'Prélude');
    assert.equal(archive.get('missing-id'), null);
    assert.deepEqual(archive.search(')', 1), { results: [], matches: 0 });
    assert.equal(openArchive(join(dir, 'missing.sqlite')), null);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
