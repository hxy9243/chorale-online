import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { pipeline } from 'node:stream/promises';
import { parseArgs } from 'node:util';
import { parse } from 'csv-parse';
import { stringify } from 'csv-stringify';
import pg from 'pg';
import { from as copyFrom } from 'pg-copy-streams';
import { sourceUrl } from 'chorale-online-ui/score-source';
import { indexMusic } from '../src/music-search.mjs';

const columns = [
  'id', 'title', 'movement_title', 'composer', 'arranger', 'instruments', 'year', 'musical_key',
  'opus', 'work_number', 'era', 'time_signatures', 'license_conflict', 'source', 'license',
  'search_text', 'row_num', 'attribution',
];
const titleColumns = ['title', 'movement_title', 'song_name', 'name'];
const missingValues = new Set(['', 'nan', 'none', 'null', 'n/a', 'na']);

function field(row, ...names) {
  for (const name of names) {
    const value = row?.[name]?.replaceAll('\0', '').trim();
    if (value && !missingValues.has(value.toLowerCase())) return value.replace(/\s+/g, ' ').slice(0, 350);
  }
  return '';
}

function csv(path, required) {
  const input = createReadStream(path);
  const parser = parse({
    bom: true,
    skip_empty_lines: true,
    columns(headers) {
      if (!headers.some((name) => required.includes(name))) {
        throw new Error(`CSV must contain one of these columns: ${required.join(', ')}`);
      }
      return headers;
    },
  });
  input.on('error', (error) => parser.destroy(error));
  parser.on('close', () => input.destroy());
  return input.pipe(parser);
}

async function readEnrichment(path) {
  const records = new Map();
  if (!path) return records;
  for await (const row of csv(path, ['sheet_key'])) {
    if (row.sheet_key) records.set(row.sheet_key, row);
  }
  return records;
}

async function* metadata(path, source, enrichment, stats) {
  let rowIndex = 0;
  let number = 0;
  for await (const row of csv(path, titleColumns)) {
    const conflictRaw = field(row, 'license_conflict').toLowerCase();
    const licenseConflict = ['true', 'false'].includes(conflictRaw) ? conflictRaw : 'unknown';
    const currentIndex = rowIndex++;
    if (licenseConflict === 'true') {
      stats.skippedConflicts++;
      continue;
    }
    const extra = enrichment.get(row.sheet_key);
    const key = field(row, 'sheet_key', 'path', 'id') || 'row:' + currentIndex;
    const id = createHash('sha256').update(source + '/' + key).digest('hex').slice(0, 32);
    const title = field(row, ...titleColumns) || 'Untitled score';
    const movement = field(row, 'movement_title');
    const name = field(row, 'source_name');
    const format = field(row, 'source_format');
    const url = sourceUrl(row.source_url?.trim());
    number++;
    yield {
      ...indexMusic({
        id,
        title,
        movement_title: movement === title ? '' : movement,
        composer: field(extra, 'composer_canonical') || field(row, 'composer_canonical', 'composer', 'composer_name', 'artist', 'artist_name'),
        arranger: field(row, 'arranger'),
        instruments: field(row, 'instruments', 'instrumentation', 'instrument'),
        year: field(row, 'year'),
        musical_key: field(row, 'keys', 'key'),
        opus: field(row, 'opus'),
        work_number: field(row, 'work_number'),
        era: field(extra, 'era') || field(row, 'era'),
        time_signatures: field(row, 'time_signatures'),
        license_conflict: licenseConflict,
        source: field(row, 'source') || source,
        license: field(row, 'license'),
      }),
      row_num: number,
      attribution: JSON.stringify({ name: name || undefined, format: format || undefined, url }),
    };
  }
}

export async function importArchive(client, { path, source, enrichmentPath, replaceFiles = false }) {
  const enrichment = await readEnrichment(enrichmentPath);
  const schema = await readFile(new URL('../src/archive-schema.sql', import.meta.url), 'utf8');
  const stats = { skippedConflicts: 0 };
  await client.query('BEGIN');
  try {
    await client.query("SELECT pg_advisory_xact_lock(hashtext('chorale-online:archive-import'))");
    await client.query(schema);
    await client.query('ALTER TABLE archive_score ADD COLUMN IF NOT EXISTS row_num integer');
    await client.query("ALTER TABLE archive_score ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT ''");
    await client.query("ALTER TABLE archive_score ADD COLUMN IF NOT EXISTS license text NOT NULL DEFAULT ''");
    await client.query('CREATE UNIQUE INDEX IF NOT EXISTS archive_score_row_num_idx ON archive_score (row_num) WHERE row_num IS NOT NULL');

    if (replaceFiles) {
      await client.query('TRUNCATE archive_score_file, archive_score, archive_term, archive_info');
      const copy = client.query(copyFrom(`COPY archive_score (${columns.join(', ')}) FROM STDIN WITH (FORMAT csv)`));
      await pipeline(metadata(path, source, enrichment, stats), stringify({ columns, quoted_empty: true }), copy);
    } else {
      await client.query(`
        CREATE TEMP TABLE archive_score_staging (
          id text PRIMARY KEY,
          title text NOT NULL,
          movement_title text NOT NULL,
          composer text NOT NULL,
          arranger text NOT NULL,
          instruments text NOT NULL,
          year text NOT NULL,
          musical_key text NOT NULL,
          opus text NOT NULL,
          work_number text NOT NULL,
          era text NOT NULL,
          time_signatures text NOT NULL,
          license_conflict text NOT NULL,
          source text NOT NULL,
          license text NOT NULL,
          search_text text NOT NULL,
          row_num integer,
          attribution jsonb NOT NULL
        ) ON COMMIT DROP
      `);
      const copy = client.query(copyFrom(`COPY archive_score_staging (${columns.join(', ')}) FROM STDIN WITH (FORMAT csv)`));
      await pipeline(metadata(path, source, enrichment, stats), stringify({ columns, quoted_empty: true }), copy);
      await client.query('DELETE FROM archive_score WHERE id NOT IN (SELECT id FROM archive_score_staging)');
      await client.query('UPDATE archive_score SET row_num = NULL');
      await client.query(`
        INSERT INTO archive_score (${columns.join(', ')})
        SELECT ${columns.join(', ')} FROM archive_score_staging
        ON CONFLICT (id) DO UPDATE SET
          title = EXCLUDED.title,
          movement_title = EXCLUDED.movement_title,
          composer = EXCLUDED.composer,
          arranger = EXCLUDED.arranger,
          instruments = EXCLUDED.instruments,
          year = EXCLUDED.year,
          musical_key = EXCLUDED.musical_key,
          opus = EXCLUDED.opus,
          work_number = EXCLUDED.work_number,
          era = EXCLUDED.era,
          time_signatures = EXCLUDED.time_signatures,
          license_conflict = EXCLUDED.license_conflict,
          source = EXCLUDED.source,
          license = EXCLUDED.license,
          search_text = EXCLUDED.search_text,
          row_num = EXCLUDED.row_num,
          attribution = coalesce(archive_score.attribution, '{}'::jsonb) || EXCLUDED.attribution
      `);
      await client.query('TRUNCATE archive_term, archive_info');
    }

    const { rows: [info] } = await client.query(`
      INSERT INTO archive_info (source, count, average_length)
      SELECT $1, count(*), avg(document_length) FROM archive_score HAVING count(*) > 0
      RETURNING source, count
    `, [source]);
    if (!info) throw new Error('CSV has no non-conflicting records');
    await client.query(`
      INSERT INTO archive_term (term, document_count)
      SELECT word, ndoc FROM ts_stat('SELECT document FROM archive_score');
      ANALYZE archive_score;
      ANALYZE archive_term;
    `);
    await client.query('COMMIT');
    return { ...info, skippedConflicts: stats.skippedConflicts };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}

async function main() {
  const { values, positionals: [path, extra] } = parseArgs({
    allowPositionals: true,
    options: {
      source: { type: 'string', default: 'openmusic' },
      enrichment: { type: 'string' },
      'replace-files': { type: 'boolean', default: false },
    },
  });
  if (!path || extra || !['openmusic', 'pdmx'].includes(values.source)) {
    throw new Error('Usage: npm run import:archive -- <csv> [--source openmusic|pdmx] [--enrichment classical_music.csv] [--replace-files]');
  }
  if (!process.env.DATABASE_URL) throw new Error('Set DATABASE_URL to the Postgres database before importing.');
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  try {
    await client.connect();
    const { count, source, skippedConflicts } = await importArchive(client, {
      path,
      source: values.source,
      enrichmentPath: values.enrichment,
      replaceFiles: values['replace-files'],
    });
    console.log(`Imported ${count.toLocaleString()} metadata records from ${source} (skipped ${skippedConflicts.toLocaleString()} license conflicts).`);
  } finally {
    await client.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => { console.error(error.message); process.exitCode = 1; });
}
