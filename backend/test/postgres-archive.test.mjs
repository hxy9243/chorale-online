import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import pg from 'pg';
import { importArchive } from '../scripts/import-archive.mjs';
import { archiveQuery, postgresArchive } from '../src/archive-postgres.mjs';

test('music query normalizes catalog numbers, accidentals, accents, and compact opus notation', () => {
  assert.deepEqual(archiveQuery('Frédéric Chopin E♭ maj op09no02'), archiveQuery('Frederic Chopin E-flat Major Opus 9 No. 2'));
  assert.deepEqual(archiveQuery('Mozart KV 545').exact, ['k545']);
  assert.deepEqual(archiveQuery('Bach BWV Anh. 114').exact, ['bwvanh114']);
  assert.deepEqual(archiveQuery('(&*) OR').text, ['or']);
});

test('imports and ranks PostgreSQL catalog records with key fallback and atomic replacement', {
  skip: !process.env.TEST_DATABASE_URL,
}, async () => {
  const connectionString = process.env.TEST_DATABASE_URL;
  const client = new pg.Client({ connectionString });
  const schema = 'chorale_test_' + randomBytes(6).toString('hex');
  const pool = new pg.Pool({ connectionString, options: `-c search_path=${schema}` });
  const path = await mkdtemp(join(tmpdir(), 'chorale-postgres-'));
  try {
    await client.connect();
    await client.query(`CREATE SCHEMA ${schema}`);
    await client.query(`SET search_path TO ${schema}`);
    const scores = join(path, 'metadata.csv');
    const enrichment = join(path, 'classical.csv');
    const header = 'sheet_key,path,title,composer,keys,instruments\n';
    await writeFile(enrichment, 'sheet_key,composer_canonical,era\nflat,Frédéric Chopin,Romantic\n');
    await writeFile(scores, header.trimEnd() + ',source_name,source_format,source_url\n' + [
      'flat,/local/file.mxl,Nocturne Op.9 No.2,Chopin,Eb,Piano',
      'neighbor,/local/file2.mxl,Nocturne Op.9 No.20,Chopin,E,Piano',
      'other,/local/file3.mxl,Nocturne Op.29 No.2,Chopin,E,Piano',
      'repeat,local,Polonaise Polonaise,Chopin,,Piano',
      'once,local,Polonaise Study,Chopin,,Piano',
      ...Array.from({ length: 26 }, (_, index) => `bach${index},local,Prélude ${index},Bach,C,Piano`),
    ].map((row, index) => row + ([
      ',Study archive,MusicXML,https://example.org/edition',
      ',Study archive,MusicXML,file:///local/file2.mxl',
    ][index] ?? ',,,')).join('\n'));

    const archive = postgresArchive(pool);
    const options = { path: scores, source: 'openmusic', enrichmentPath: enrichment };
    assert.deepEqual(await importArchive(client, options), { source: 'openmusic', count: 31, skippedConflicts: 0 });
    const fallback = await archive.find('chopin E maj op9no2', 1);
    assert.equal(fallback.matches, 1);
    assert.equal(fallback.keyFallback, true);
    const [result] = fallback.results;
    assert.equal(result.composer, 'Frédéric Chopin');
    assert.equal(result.musical_key, 'E-flat major');
    assert.equal(result.era, 'Romantic');
    assert.equal(result.work_number, '2');
    assert.ok(!('path' in result) && !('search_text' in result));
    assert.equal((await archive.find('chop E♭ major opus9 no. 2', 1)).keyFallback, undefined);
    assert.equal((await archive.find('chopin E major opus9 no20', 1)).results[0].musical_key, 'E major');
    assert.equal((await archive.find('Polonaise', 1)).results[0].title, 'Polonaise Polonaise');
    assert.equal((await archive.find('bach prelu', 1)).results.length, 25);
    assert.equal((await archive.find('bach prelu', 2)).results.length, 1);
    assert.equal((await archive.find('bach prelu', 3)).matches, 26);

    const shuffled = await archive.random(5);
    assert.equal(shuffled.info.count, 31);
    assert.equal(shuffled.results.length, 5);
    assert.equal(new Set(shuffled.results.map(({ id }) => id)).size, 5);
    assert.ok(!('path' in shuffled.results[0]) && !('search_text' in shuffled.results[0]));
    assert.ok(!('row_num' in shuffled.results[0]));
    assert.equal((await archive.random(0)).results.length, 1);
    assert.equal((await archive.random(99)).results.length, 31);
    const fetched = await archive.get(result.id);
    assert.equal(fetched.result.id, result.id);
    assert.equal(fetched.result.composer, 'Frédéric Chopin');
    assert.deepEqual(fetched.result.attribution, {
      name: 'Study archive', format: 'MusicXML', url: 'https://example.org/edition',
    });
    const neighbor = (await archive.find('chopin op9no20', 1)).results[0];
    assert.deepEqual((await archive.get(neighbor.id)).result.attribution, { name: 'Study archive', format: 'MusicXML' });
    const browsed = await archive.browse(new URLSearchParams({
      instrument: 'Solo piano', composer: 'Frédéric Chopin', form: 'Nocturne', era: 'Romantic',
    }));
    assert.equal(browsed.matches, 1);
    assert.equal(browsed.results[0].id, result.id);
    assert.equal(browsed.results[0].available, false);
    assert.equal(browsed.facets.instrument.find(({ label }) => label === 'Piano').count, 1);
    assert.deepEqual((await archive.availability([result.id])).results, [{ id: result.id, available: false }]);
    const filteredFallback = await archive.browse(new URLSearchParams('q=chopin+E+maj+op9no2&form=Nocturne'));
    assert.equal(filteredFallback.keyFallback, true);
    assert.equal(filteredFallback.results[0].id, result.id);
    assert.equal((await archive.get('missing-id')).result, null);

    // Verify license_conflict filtering and archive_score_file preservation across metadata re-imports.
    const conflictScores = join(path, 'conflicts.csv');
    await writeFile(conflictScores, 'sheet_key,path,title,composer,keys,instruments,license_conflict,license\n' + [
      'clean1,local,Clean Prelude,Bach,C,Piano,false,CC0 1.0',
      'bad1,local,Conflict Prelude,Bach,C,Piano,true,PDMX conflict',
      'unk1,local,Unknown Prelude,Bach,C,Piano,unknown,',
    ].join('\n'));
    assert.deepEqual(await importArchive(client, { path: conflictScores, source: 'pdmx' }), {
      source: 'pdmx', count: 2, skippedConflicts: 1,
    });
    const cleanRow = (await archive.find('Clean Prelude', 1)).results[0];
    const unkRow = (await archive.find('Unknown Prelude', 1)).results[0];
    assert.equal((await archive.find('Conflict Prelude', 1)).matches, 0);
    await client.query('INSERT INTO archive_score_file (id, mxl, abc) VALUES ($1, $2, $3)', [cleanRow.id, Buffer.from('mxl'), 'X:1\nK:C\nC']);
    await client.query('INSERT INTO archive_score_file (id, mxl, abc) VALUES ($1, $2, $3)', [unkRow.id, Buffer.from('mxl'), 'X:1\nK:C\nD']);
    assert.ok(await archive.getFile(cleanRow.id));
    assert.equal(await archive.getFile(unkRow.id), null);
    const allowed = new Map((await archive.browse(new URLSearchParams('form=Prelude'))).results
      .map(({ id, available }) => [id, available]));
    assert.equal(allowed.get(cleanRow.id), true);
    assert.equal(allowed.get(unkRow.id), false);
    assert.equal((await archive.random(5)).results.find(({ id }) => id === unkRow.id).available, false);
    await client.query("UPDATE archive_info SET source = 'mixed'");
    assert.deepEqual(new Map((await archive.availability([cleanRow.id, unkRow.id])).results
      .map(({ id, available }) => [id, available])), allowed);

    // Re-importing without --replace-files preserves matching archive_score_file rows.
    assert.deepEqual(await importArchive(client, { path: conflictScores, source: 'pdmx' }), {
      source: 'pdmx', count: 2, skippedConflicts: 1,
    });
    assert.equal((await client.query('SELECT count(*)::int AS n FROM archive_score_file')).rows[0].n, 2);

    // Defensive read filtering excludes rows even if marked 'true' directly in SQL.
    await client.query("UPDATE archive_score SET license_conflict = 'true' WHERE id = $1", [cleanRow.id]);
    assert.equal((await archive.get(cleanRow.id)).result, null);
    assert.equal(await archive.getFile(cleanRow.id), null);
    assert.equal((await archive.find('Clean Prelude', 1)).matches, 0);
    assert.equal((await archive.browse(new URLSearchParams('form=Prelude'))).matches, 1);
    assert.deepEqual((await archive.availability([cleanRow.id, unkRow.id])).results, [{ id: unkRow.id, available: false }]);

    // Confirm TABLESAMPLE fallback works on legacy schemas without row_num and >1000 rows.
    const bulkRows = Array.from({ length: 1_050 }, (_, index) => `row${index},local,Etude ${index},Chopin,C,Piano`);
    await writeFile(scores, header + bulkRows.join('\n'));
    assert.deepEqual(await importArchive(client, { ...options, replaceFiles: true }), { source: 'openmusic', count: 1_050, skippedConflicts: 0 });
    assert.equal((await client.query('SELECT count(*)::int AS n FROM archive_score_file')).rows[0].n, 0);
    const rowNumStats = await client.query('SELECT min(row_num)::int AS lo, max(row_num)::int AS hi, count(*)::int AS n FROM archive_score');
    assert.deepEqual(rowNumStats.rows[0], { lo: 1, hi: 1_050, n: 1_050 });
    const indexedSample = await archive.random(8);
    assert.equal(indexedSample.results.length, 8);
    assert.equal(new Set(indexedSample.results.map(({ id }) => id)).size, 8);

    await client.query('ALTER TABLE archive_score DROP COLUMN row_num');
    const legacySample = await archive.random(8);
    assert.equal(legacySample.results.length, 8);
    assert.equal(new Set(legacySample.results.map(({ id }) => id)).size, 8);
    await client.query('ALTER TABLE archive_score DROP COLUMN attribution');
    assert.equal((await archive.get(legacySample.results[0].id)).result.attribution, null);

    // Verify missing-table (42P01) handling across find, random, and get.
    await client.query('DROP TABLE archive_score_file, archive_info, archive_term, archive_score');
    assert.deepEqual(await archive.find('chopin', 1), { info: null, results: [], matches: 0 });
    assert.deepEqual(await archive.random(8), { info: null, results: [] });
    assert.deepEqual(await archive.get('any'), { info: null, result: null });

    await writeFile(scores, 'invalid_column\nAnything\n');
    await assert.rejects(importArchive(client, options), /CSV must contain/);
    assert.deepEqual(await archive.find('chopin op9no2', 1), { info: null, results: [], matches: 0 });
  } finally {
    await pool.end();
    await client.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`).catch(() => {});
    await client.end();
    await rm(path, { recursive: true, force: true });
  }
});
