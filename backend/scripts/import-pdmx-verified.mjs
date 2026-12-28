import { createHash } from 'node:crypto';
import { createReadStream, existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { parse } from 'csv-parse';
import { stringify } from 'csv-stringify';
import pg from 'pg';
import { from as copyFrom } from 'pg-copy-streams';
import { indexMusic } from '../src/music-search.mjs';

const MISSING = new Set(['', 'nan', 'none', 'null', 'n/a', 'na']);
const MAX_MXL_BYTES = 2_000_000;
const SOURCE_URL = 'https://zenodo.org/records/15571083';
const SOURCE_REF = 'pdmx-v9';

const LICENSE_MAP = {
  publicdomain: {
    spdx: 'PDM-1.0',
    url: 'https://creativecommons.org/publicdomain/mark/1.0/',
  },
  'cc-zero': {
    spdx: 'CC0-1.0',
    url: 'https://creativecommons.org/publicdomain/zero/1.0/',
  },
  'cc-by': {
    spdx: 'CC-BY-4.0',
    url: 'https://creativecommons.org/licenses/by/4.0/',
  },
  'cc-by-sa': {
    spdx: 'CC-BY-SA-4.0',
    url: 'https://creativecommons.org/licenses/by-sa/4.0/',
  },
};

function field(row, ...names) {
  for (const name of names) {
    const raw = row?.[name];
    if (typeof raw !== 'string') continue;
    const value = raw.replaceAll('\0', '').trim();
    if (value && !MISSING.has(value.toLowerCase())) {
      return value.replace(/\s+/g, ' ').slice(0, 350);
    }
  }
  return '';
}

function normalizeRelMxlPath(raw) {
  if (!raw) return '';
  return raw
    .trim()
    .replaceAll('\\', '/')
    .replace(/^\.\//, '')
    .replace(/^mxl\//, '');
}

async function readLocalMetadata(csvPath) {
  const byRelPath = new Map();
  if (!csvPath || !existsSync(csvPath)) return byRelPath;
  const input = createReadStream(csvPath);
  const parser = parse({ bom: true, skip_empty_lines: true, columns: true });
  input.on('error', (err) => parser.destroy(err));
  parser.on('close', () => input.destroy());
  input.pipe(parser);
  for await (const row of parser) {
    const rel = normalizeRelMxlPath(row.path);
    if (!rel) continue;
    byRelPath.set(rel, {
      sheet_key: field(row, 'sheet_key'),
      title: field(row, 'title'),
      movement_title: field(row, 'movement_title'),
      composer: field(row, 'composer'),
      arranger: field(row, 'arranger'),
      instruments: field(row, 'instruments'),
      year: field(row, 'year'),
      musical_key: field(row, 'keys'),
      time_signatures: field(row, 'time_signatures'),
    });
  }
  return byRelPath;
}

function mapLicense(rawLicense, rawLicenseUrl) {
  const key = rawLicense.toLowerCase();
  const mapped = LICENSE_MAP[key];
  if (!mapped) return null;
  return {
    spdx: mapped.spdx,
    url: rawLicenseUrl && rawLicenseUrl.startsWith('https://') ? rawLicenseUrl : mapped.url,
  };
}

const STAGING_COLUMNS = [
  'id', 'title', 'movement_title', 'composer', 'arranger', 'instruments', 'year',
  'musical_key', 'opus', 'work_number', 'era', 'time_signatures', 'license_conflict',
  'source', 'license', 'source_url', 'source_ref', 'source_path', 'license_url',
  'attribution', 'imported_at', 'search_text', 'provenance',
];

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
        if (mxl.length > 0 && mxl.length <= MAX_MXL_BYTES) {
          results.push({ id: item.id, mxl });
        }
      } catch {
        // Missing or unreadable file; counted outside.
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
  return results;
}

export async function runImport({
  pdmxCsv,
  localCsv,
  mxlDir,
  dryRun = false,
  batchSize = 500,
  databaseUrl,
}) {
  if (!existsSync(pdmxCsv)) throw new Error(`PDMX CSV not found: ${pdmxCsv}`);
  const mxlRoot = resolve(mxlDir);
  if (!existsSync(mxlRoot)) throw new Error(`MXL directory not found: ${mxlRoot}`);

  console.log(`Loading local metadata enrichment from ${localCsv ?? '(none)'}...`);
  const localMeta = await readLocalMetadata(localCsv);
  console.log(`Loaded ${localMeta.size.toLocaleString()} local metadata rows.`);

  const stats = {
    totalRows: 0,
    skippedConflict: 0,
    skippedUnsupportedLicense: 0,
    unsupportedLicenses: {},
    skippedMissingMxl: 0,
    skippedOversize: 0,
    eligibleRows: 0,
    byLicense: {},
    chopinTotal: 0,
    chopinEligible: 0,
    chopinNocturnesTotal: 0,
    chopinNocturnesEligible: 0,
    chopinNocturnes: [],
  };

  const importedAt = new Date().toISOString();
  const input = createReadStream(pdmxCsv);
  const parser = parse({
    bom: true,
    skip_empty_lines: true,
    columns: true,
    relax_quotes: true,
  });
  input.on('error', (err) => parser.destroy(err));
  parser.on('close', () => input.destroy());
  input.pipe(parser);

  const client = dryRun ? null : new pg.Client({ connectionString: databaseUrl });
  let copyStream = null;
  let stringifier = null;
  let fileQueue = [];
  let filesInserted = 0;

  try {
    if (client) {
      await client.connect();
      const schema = await readFile(new URL('../src/archive-schema.sql', import.meta.url), 'utf8');
      await client.query('BEGIN');
      await client.query("SELECT pg_advisory_xact_lock(hashtext('chorale-online:archive-import'))");
      await client.query(schema);
      await client.query(`
        CREATE TEMP TABLE pdmx_score_staging (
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
          source_url text NOT NULL,
          source_ref text NOT NULL,
          source_path text NOT NULL,
          license_url text NOT NULL,
          attribution text NOT NULL,
          imported_at timestamptz,
          search_text text NOT NULL,
          provenance jsonb NOT NULL
        ) ON COMMIT DROP
      `);
      stringifier = stringify({ columns: STAGING_COLUMNS, quoted_empty: true });
      copyStream = client.query(copyFrom(`COPY pdmx_score_staging (${STAGING_COLUMNS.join(', ')}) FROM STDIN WITH (FORMAT csv)`));
      stringifier.pipe(copyStream);
    }

    const flushFiles = async () => {
      if (!client || !fileQueue.length) return;
      const batch = fileQueue;
      fileQueue = [];
      const loaded = await readBatch(batch, mxlRoot);
      if (!loaded.length) return;
      const ids = loaded.map((r) => r.id);
      const bytes = loaded.map((r) => r.mxl);
      const { rowCount } = await client.query(`
        INSERT INTO archive_score_file (id, mxl)
        SELECT input.id, input.mxl
        FROM unnest($1::text[], $2::bytea[]) AS input(id, mxl)
        JOIN archive_score score ON score.id = input.id AND score.license_conflict = 'false'
        ON CONFLICT (id) DO NOTHING
      `, [ids, bytes]);
      filesInserted += rowCount ?? 0;
    };

    const seenIds = new Set();

    for await (const row of parser) {
      stats.totalRows++;
      const relPath = normalizeRelMxlPath(row.mxl);
      const conflict = field(row, 'license_conflict').toLowerCase();
      const rawLicense = field(row, 'license');
      const rawLicenseUrl = field(row, 'license_url');
      const titleRaw = field(row, 'title', 'song_name');
      const composerRaw = field(row, 'composer_name', 'artist_name');
      const blob = `${titleRaw} ${field(row, 'subtitle')} ${composerRaw}`.toLowerCase();
      const isChopin = blob.includes('chopin');
      const isNocturne = isChopin && (blob.includes('nocturn') || blob.includes('nokturn') || blob.includes('notturn'));
      if (isChopin) stats.chopinTotal++;
      if (isNocturne) stats.chopinNocturnesTotal++;

      if (conflict !== 'false') {
        stats.skippedConflict++;
        if (isNocturne) {
          stats.chopinNocturnes.push({ relPath, title: titleRaw, composer: composerRaw, license: rawLicense, license_conflict: conflict, eligible: false, reason: 'license_conflict' });
        }
        continue;
      }

      const lic = mapLicense(rawLicense, rawLicenseUrl);
      if (!lic) {
        stats.skippedUnsupportedLicense++;
        stats.unsupportedLicenses[rawLicense || '(empty)'] = (stats.unsupportedLicenses[rawLicense || '(empty)'] ?? 0) + 1;
        if (isNocturne) {
          stats.chopinNocturnes.push({ relPath, title: titleRaw, composer: composerRaw, license: rawLicense, license_conflict: conflict, eligible: false, reason: 'unsupported_license' });
        }
        continue;
      }

      if (!relPath) {
        stats.skippedMissingMxl++;
        continue;
      }

      const fullPath = resolve(mxlRoot, relPath);
      if (!fullPath.startsWith(mxlRoot + sep) || !existsSync(fullPath)) {
        stats.skippedMissingMxl++;
        if (isNocturne) {
          stats.chopinNocturnes.push({ relPath, title: titleRaw, composer: composerRaw, license: lic.spdx, license_conflict: conflict, eligible: false, reason: 'missing_mxl' });
        }
        continue;
      }

      const extra = localMeta.get(relPath);
      const idKey = extra?.sheet_key || relPath;
      const id = createHash('sha256').update(`pdmx/${idKey}`).digest('hex').slice(0, 32);
      if (seenIds.has(id)) continue;
      seenIds.add(id);

      stats.eligibleRows++;
      stats.byLicense[lic.spdx] = (stats.byLicense[lic.spdx] ?? 0) + 1;
      if (isChopin) stats.chopinEligible++;
      if (isNocturne) {
        stats.chopinNocturnesEligible++;
        stats.chopinNocturnes.push({ relPath, title: titleRaw || extra?.title || '', composer: composerRaw || extra?.composer || '', license: lic.spdx, license_conflict: conflict, eligible: true, reason: 'ok' });
      }

      if (!dryRun) {
        const title = field(row, 'title', 'song_name') || extra?.title || 'Untitled score';
        const movement = extra?.movement_title && extra.movement_title !== title ? extra.movement_title : '';
        const record = indexMusic({
          id,
          title,
          movement_title: movement,
          composer: field(row, 'composer_name', 'artist_name') || extra?.composer || '',
          arranger: extra?.arranger || '',
          instruments: extra?.instruments || '',
          year: extra?.year || '',
          musical_key: extra?.musical_key || '',
          opus: '',
          work_number: '',
          era: field(row, 'genres').toLowerCase().includes('classical') ? 'Classical' : '',
          time_signatures: extra?.time_signatures || '',
          license_conflict: 'false',
          source: 'pdmx',
          license: lic.spdx,
        });
        const attribution = `PDMX v9 (Long et al., Zenodo 15571083); upstream upload license: ${lic.spdx}`;
        const provenance = JSON.stringify({
          name: 'PDMX v9',
          format: 'mxl',
          url: SOURCE_URL,
          license_conflict: 'false',
          subset_rated: row['subset:rated'] === 'True',
          subset_deduplicated: row['subset:deduplicated'] === 'True',
          subset_all_valid: row['subset:all_valid'] === 'True',
          rating: row.rating && row.rating !== 'NA' ? Number(row.rating) : undefined,
        });
        const outRow = {
          ...record,
          source_url: SOURCE_URL,
          source_ref: SOURCE_REF,
          source_path: `mxl/${relPath}`,
          license_url: lic.url,
          attribution,
          imported_at: importedAt,
          provenance,
        };
        if (!stringifier.write(outRow)) {
          await new Promise((r) => stringifier.once('drain', r));
        }
        fileQueue.push({ id, relPath });
        if (stats.eligibleRows % 25_000 === 0) {
          console.log(`Staged ${stats.eligibleRows.toLocaleString()} verified PDMX rows (scanned ${stats.totalRows.toLocaleString()})...`);
        }
      }
    }

    if (client) {
      await new Promise((resolveDone, rejectDone) => {
        copyStream.on('finish', resolveDone);
        copyStream.on('error', rejectDone);
        stringifier.on('error', rejectDone);
        stringifier.end();
      });

      console.log('Merging staged PDMX rows additively into archive_score...');
      await client.query(`
        INSERT INTO archive_score (${STAGING_COLUMNS.join(', ')})
        SELECT ${STAGING_COLUMNS.join(', ')} FROM pdmx_score_staging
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
          source_url = EXCLUDED.source_url,
          source_ref = EXCLUDED.source_ref,
          source_path = EXCLUDED.source_path,
          license_url = EXCLUDED.license_url,
          attribution = EXCLUDED.attribution,
          imported_at = EXCLUDED.imported_at,
          search_text = EXCLUDED.search_text,
          provenance = EXCLUDED.provenance
      `);
      await client.query('COMMIT');

      console.log(`Importing ${fileQueue.length.toLocaleString()} .mxl binaries into archive_score_file...`);
      const allQueued = fileQueue;
      fileQueue = [];
      const startedAt = Date.now();
      for (let i = 0; i < allQueued.length; i += batchSize) {
        const slice = allQueued.slice(i, i + batchSize);
        fileQueue = slice;
        await flushFiles();
        if ((i + batchSize) % 10_000 < batchSize) {
          const secs = ((Date.now() - startedAt) / 1000).toFixed(1);
          console.log(`MXL progress: ${Math.min(i + batchSize, allQueued.length).toLocaleString()} / ${allQueued.length.toLocaleString()} (inserted=${filesInserted.toLocaleString()}, ${secs}s)`);
        }
      }

      console.log('Recomputing row_num, archive_info, and archive_term...');
      await client.query('BEGIN');
      await client.query("SELECT pg_advisory_xact_lock(hashtext('chorale-online:archive-import'))");
      await client.query('UPDATE archive_score SET row_num = NULL');
      await client.query(`
        WITH numbered AS (
          SELECT id, row_number() OVER (ORDER BY id)::integer AS rn
          FROM archive_score
        )
        UPDATE archive_score score
        SET row_num = numbered.rn
        FROM numbered
        WHERE score.id = numbered.id
      `);
      await client.query('TRUNCATE archive_term, archive_info');
      await client.query(`
        INSERT INTO archive_info (source, count, average_length)
        SELECT 'mixed', count(*), avg(document_length) FROM archive_score HAVING count(*) > 0
      `);
      await client.query(`
        INSERT INTO archive_term (term, document_count)
        SELECT word, ndoc FROM ts_stat('SELECT document FROM archive_score')
      `);
      await client.query('ANALYZE archive_score');
      await client.query('ANALYZE archive_score_file');
      await client.query('ANALYZE archive_term');
      await client.query('COMMIT');
    }

    return { ...stats, filesInserted };
  } catch (error) {
    if (client) {
      try { await client.query('ROLLBACK'); } catch { /* ignore */ }
    }
    throw error;
  } finally {
    if (client) await client.end();
  }
}

async function main() {
  const { values } = parseArgs({
    options: {
      'pdmx-csv': { type: 'string' },
      'local-csv': { type: 'string' },
      'mxl-dir': { type: 'string' },
      'dry-run': { type: 'boolean', default: false },
      'batch-size': { type: 'string', default: '500' },
    },
  });
  if (!values['pdmx-csv'] || !values['mxl-dir']) {
    throw new Error('Usage: node backend/scripts/import-pdmx-verified.mjs --pdmx-csv <PDMX.csv> --mxl-dir <mxl/> [--local-csv <metadata.csv>] [--dry-run]');
  }
  if (!values['dry-run'] && !process.env.DATABASE_URL) {
    throw new Error('Set DATABASE_URL before running without --dry-run.');
  }
  const result = await runImport({
    pdmxCsv: values['pdmx-csv'],
    localCsv: values['local-csv'],
    mxlDir: values['mxl-dir'],
    dryRun: values['dry-run'],
    batchSize: Number.parseInt(values['batch-size'], 10) || 500,
    databaseUrl: process.env.DATABASE_URL,
  });
  console.log(JSON.stringify(result, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  });
}
