import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { parse } from 'csv-parse';
import pg from 'pg';

const missingValues = new Set(['', 'nan', 'none', 'null', 'n/a', 'na']);

function field(row, ...names) {
  for (const name of names) {
    const value = row?.[name]?.replaceAll('\0', '').trim();
    if (value && !missingValues.has(value.toLowerCase())) return value.replace(/\s+/g, ' ').slice(0, 350);
  }
  return '';
}

async function readBatch(items, mxlRoot, concurrency = 24) {
  const results = [];
  let cursor = 0;
  async function worker() {
    while (cursor < items.length) {
      const item = items[cursor++];
      const fullPath = resolve(mxlRoot, item.relPath);
      if (!fullPath.startsWith(mxlRoot + sep)) continue;
      try {
        const mxl = await readFile(fullPath);
        if (mxl.length > 0 && mxl.length <= 2_000_000) {
          results.push({ id: item.id, mxl });
        }
      } catch {
        // Skip missing or unreadable score files cleanly.
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
  return results;
}

async function insertBatch(client, rows, { allowUnknown = false } = {}) {
  if (!rows.length) return 0;
  const ids = rows.map((row) => row.id);
  const bytes = rows.map((row) => row.mxl);
  const licenseFilter = allowUnknown
    ? "score.license_conflict <> 'true'"
    : "score.license_conflict = 'false'";
  const { rowCount } = await client.query(`
    INSERT INTO archive_score_file (id, mxl)
    SELECT input.id, input.mxl
    FROM unnest($1::text[], $2::bytea[]) AS input(id, mxl)
    JOIN archive_score score ON score.id = input.id AND ${licenseFilter}
    ON CONFLICT (id) DO NOTHING
  `, [ids, bytes]);
  return rowCount ?? 0;
}

export async function backfillRowNum(client) {
  await client.query('ALTER TABLE archive_score ADD COLUMN IF NOT EXISTS row_num integer');
  await client.query('CREATE UNIQUE INDEX IF NOT EXISTS archive_score_row_num_idx ON archive_score (row_num) WHERE row_num IS NOT NULL');
  const { rows: [stats] } = await client.query('SELECT count(*) FILTER (WHERE row_num IS NULL)::int AS missing FROM archive_score');
  if (!stats.missing) return 0;
  const { rowCount } = await client.query(`
    WITH numbered AS (
      SELECT id, row_number() OVER (ORDER BY id)::integer AS rn
      FROM archive_score
    )
    UPDATE archive_score score
    SET row_num = numbered.rn
    FROM numbered
    WHERE score.id = numbered.id AND score.row_num IS DISTINCT FROM numbered.rn
  `);
  await client.query('ANALYZE archive_score');
  return rowCount ?? 0;
}

export async function importArchiveFiles(client, {
  csvPath, mxlDir, source = 'openmusic', batchSize = 250, limit = Infinity, allowUnknown = false,
}) {
  const mxlRoot = resolve(mxlDir);
  const schema = await readFile(new URL('../src/archive-schema.sql', import.meta.url), 'utf8');
  await client.query(schema);

  const input = createReadStream(csvPath);
  const parser = parse({ bom: true, skip_empty_lines: true, columns: true });
  input.on('error', (error) => parser.destroy(error));
  parser.on('close', () => input.destroy());
  input.pipe(parser);

  let batch = [];
  let seen = 0;
  let loaded = 0;
  let inserted = 0;
  let skippedConflicts = 0;
  const startedAt = Date.now();

  const flush = async () => {
    if (!batch.length) return;
    const files = await readBatch(batch, mxlRoot);
    batch = [];
    loaded += files.length;
    inserted += await insertBatch(client, files, { allowUnknown });
    if (seen % 10_000 < batchSize) {
      const secs = ((Date.now() - startedAt) / 1000).toFixed(1);
      console.log(`Progress: scanned=${seen.toLocaleString()} read=${loaded.toLocaleString()} inserted=${inserted.toLocaleString()} skipped_conflicts=${skippedConflicts.toLocaleString()} (${secs}s)`);
    }
  };

  let rowIndex = 0;
  for await (const row of parser) {
    if (seen >= limit) break;
    const relPath = row.path?.trim();
    const key = field(row, 'sheet_key', 'path', 'id') || 'row:' + rowIndex;
    const conflict = field(row, 'license_conflict').toLowerCase();
    rowIndex++;
    if (conflict === 'true' || (!allowUnknown && conflict !== 'false')) {
      skippedConflicts++;
      continue;
    }
    if (!relPath) continue;
    const id = createHash('sha256').update(source + '/' + key).digest('hex').slice(0, 32);
    batch.push({ id, relPath });
    seen++;
    if (batch.length >= batchSize) await flush();
  }
  await flush();
  await client.query('ANALYZE archive_score_file');
  return { scanned: seen, read: loaded, inserted, skippedConflicts };
}

async function main() {
  const { values, positionals: [csvPath] } = parseArgs({
    allowPositionals: true,
    options: {
      'mxl-dir': { type: 'string' },
      source: { type: 'string', default: 'openmusic' },
      limit: { type: 'string' },
      'skip-row-num': { type: 'boolean', default: false },
      'allow-unknown': { type: 'boolean', default: false },
    },
  });
  if (!csvPath || !values['mxl-dir'] || !['openmusic', 'pdmx'].includes(values.source)) {
    throw new Error('Usage: npm run import:files -- <metadata.csv> --mxl-dir <mxl/> [--source openmusic|pdmx] [--allow-unknown]');
  }
  if (!process.env.DATABASE_URL) throw new Error('Set DATABASE_URL to the Postgres database before importing.');
  const limit = values.limit ? Number.parseInt(values.limit, 10) : Infinity;
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  try {
    await client.connect();
    if (!values['skip-row-num']) {
      console.log('Ensuring dense row_num on archive_score…');
      const updated = await backfillRowNum(client);
      console.log(`row_num updated for ${updated.toLocaleString()} rows.`);
    }
    const summary = await importArchiveFiles(client, {
      csvPath, mxlDir: values['mxl-dir'], source: values.source, limit, allowUnknown: values['allow-unknown'],
    });
    console.log(`Done: scanned=${summary.scanned.toLocaleString()} read=${summary.read.toLocaleString()} inserted=${summary.inserted.toLocaleString()} skipped_conflicts=${summary.skippedConflicts.toLocaleString()}`);
  } finally {
    await client.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => { console.error(error.message); process.exitCode = 1; });
}
