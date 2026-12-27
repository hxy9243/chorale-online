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
  'opus', 'work_number', 'era', 'time_signatures', 'license_conflict', 'search_text', 'row_num', 'attribution',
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

async function* metadata(path, source, enrichment) {
  let number = 0;
  for await (const row of csv(path, titleColumns)) {
    const extra = enrichment.get(row.sheet_key);
    const key = field(row, 'sheet_key', 'path', 'id') || 'row:' + number;
    const id = createHash('sha256').update(source + '/' + key).digest('hex').slice(0, 32);
    const title = field(row, ...titleColumns) || 'Untitled score';
    const movement = field(row, 'movement_title');
    const conflict = field(row, 'license_conflict').toLowerCase();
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
        license_conflict: ['true', 'false'].includes(conflict) ? conflict : 'unknown',
      }),
      row_num: number,
      attribution: JSON.stringify({ name: name || undefined, format: format || undefined, url }),
    };
  }
}

export async function importArchive(client, { path, source, enrichmentPath }) {
  const enrichment = await readEnrichment(enrichmentPath);
  const schema = await readFile(new URL('../src/archive-schema.sql', import.meta.url), 'utf8');
  await client.query('BEGIN');
  try {
    await client.query("SELECT pg_advisory_xact_lock(hashtext('chorale-online:archive-import'))");
    await client.query(schema);
    await client.query('ALTER TABLE archive_score ADD COLUMN IF NOT EXISTS row_num integer');
    await client.query('CREATE UNIQUE INDEX IF NOT EXISTS archive_score_row_num_idx ON archive_score (row_num) WHERE row_num IS NOT NULL');
    await client.query('TRUNCATE archive_score_file, archive_score, archive_term, archive_info');
    const copy = client.query(copyFrom(`COPY archive_score (${columns.join(', ')}) FROM STDIN WITH (FORMAT csv)`));
    await pipeline(metadata(path, source, enrichment), stringify({ columns, quoted_empty: true }), copy);
    const { rows: [info] } = await client.query(`
      INSERT INTO archive_info (source, count, average_length)
      SELECT $1, count(*), avg(document_length) FROM archive_score HAVING count(*) > 0
      RETURNING source, count
    `, [source]);
    if (!info) throw new Error('CSV has no records');
    await client.query(`
      INSERT INTO archive_term (term, document_count)
      SELECT word, ndoc FROM ts_stat('SELECT document FROM archive_score');
      ANALYZE archive_score;
      ANALYZE archive_term;
    `);
    await client.query('COMMIT');
    return info;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}

async function main() {
  const { values, positionals: [path, extra] } = parseArgs({
    allowPositionals: true,
    options: { source: { type: 'string', default: 'openmusic' }, enrichment: { type: 'string' } },
  });
  if (!path || extra || !['openmusic', 'pdmx'].includes(values.source)) {
    throw new Error('Usage: npm run import:archive -- <csv> [--source openmusic|pdmx] [--enrichment classical_music.csv]');
  }
  if (!process.env.DATABASE_URL) throw new Error('Set DATABASE_URL to the Postgres database before importing.');
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  try {
    await client.connect();
    const { count, source } = await importArchive(client, { path, source: values.source, enrichmentPath: values.enrichment });
    console.log(`Imported ${count.toLocaleString()} metadata records from ${source}.`);
  } finally {
    await client.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => { console.error(error.message); process.exitCode = 1; });
}
