import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, stat } from 'node:fs/promises';
import { basename, extname, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs, promisify } from 'node:util';
import pg from 'pg';
import { indexMusic } from '../src/music-search.mjs';

const execFileAsync = promisify(execFile);
const scoreExtensions = new Set(['.mxl', '.mscx', '.mscz']);
const maxMxlBytes = 2_000_000;

async function collectFiles(dir, out = []) {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      await collectFiles(full, out);
    } else if (scoreExtensions.has(extname(entry.name).toLowerCase())) {
      out.push(full);
    }
  }
  return out.sort();
}

function titleFromFilename(filePath) {
  const stem = basename(filePath, extname(filePath));
  return stem.replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 350) || 'Untitled score';
}

async function readTsvMetadata(tsvPath) {
  const map = new Map();
  if (!tsvPath || !existsSync(tsvPath)) return map;
  const text = await readFile(tsvPath, 'utf8');
  const lines = text.split(/\r?\n/).filter(Boolean);
  if (lines.length < 2) return map;
  const headers = lines[0].split('\t');
  for (let i = 1; i < lines.length; i++) {
    const parts = lines[i].split('\t');
    const row = {};
    for (let j = 0; j < headers.length; j++) row[headers[j]] = parts[j] ?? '';
    if (row.rel_path) map.set(row.rel_path.replaceAll('\\', '/'), row);
    if (row.piece) map.set(row.piece, row);
  }
  return map;
}

function keyFromSignature(raw) {
  const match = String(raw ?? '').match(/(-?\d+)/);
  if (!match) return '';
  const fifths = Number(match[1]);
  const major = {
    '-7': 'Cb', '-6': 'Gb', '-5': 'Db', '-4': 'Ab', '-3': 'Eb', '-2': 'Bb', '-1': 'F',
    '0': 'C', '1': 'G', '2': 'D', '3': 'A', '4': 'E', '5': 'B', '6': 'F#', '7': 'C#',
  };
  return major[String(fifths)] ? `${major[String(fifths)]} major` : '';
}

function timeSigFromRaw(raw) {
  const match = String(raw ?? '').match(/(\d+\s*\/\s*\d+)/);
  return match ? match[1].replace(/\s+/g, '') : '';
}

async function convertToMxl(srcPath, outPath, converter = 'mscore') {
  if (existsSync(outPath)) {
    const info = await stat(outPath);
    if (info.size > 0) return outPath;
  }
  await mkdir(join(outPath, '..'), { recursive: true });
  await execFileAsync(converter, ['-o', outPath, srcPath], {
    env: { ...process.env, QT_QPA_PLATFORM: 'offscreen' },
    timeout: 60_000,
    maxBuffer: 10 * 1024 * 1024,
  });
  return outPath;
}

export async function importCleanCorpus(client, {
  dir,
  subdir = '',
  source,
  license,
  verifyLicenseFile,
  composer = '',
  instruments = '',
  era = '',
  mxlCache,
  converter = 'mscore',
  metadataTsv = '',
  limit = Infinity,
  concurrency = 4,
}) {
  const rootDir = resolve(dir);
  const licensePath = resolve(rootDir, verifyLicenseFile);
  if (!licensePath.startsWith(rootDir + sep) || !existsSync(licensePath)) {
    throw new Error(`License verification file not found inside corpus: ${verifyLicenseFile}`);
  }
  const scanDir = subdir ? resolve(rootDir, subdir) : rootDir;
  if (scanDir !== rootDir && !scanDir.startsWith(rootDir + sep)) {
    throw new Error('Subdirectory must stay inside corpus root.');
  }
  const files = (await collectFiles(scanDir)).slice(0, limit);
  const cacheRoot = resolve(mxlCache || join(rootDir, '.mxl-cache'));
  const tsvMap = await readTsvMetadata(metadataTsv ? resolve(rootDir, metadataTsv) : '');

  let converted = 0;
  let failed = 0;
  let skippedOversize = 0;
  const records = [];
  let cursor = 0;

  async function worker() {
    while (cursor < files.length) {
      const fullPath = files[cursor++];
      const relPath = relative(rootDir, fullPath).replaceAll('\\', '/');
      const ext = extname(fullPath).toLowerCase();
      let mxlPath = fullPath;
      try {
        if (ext === '.mscx' || ext === '.mscz') {
          const target = join(cacheRoot, relPath.replace(/\.(mscx|mscz)$/i, '.mxl'));
          const existed = existsSync(target);
          mxlPath = await convertToMxl(fullPath, target, converter);
          if (!existed) converted++;
        }
        const mxl = await readFile(mxlPath);
        if (!mxl.length || mxl.length > maxMxlBytes) {
          skippedOversize++;
          continue;
        }
        const meta = tsvMap.get(relPath) ?? tsvMap.get(basename(fullPath, ext)) ?? {};
        const title = (meta.workTitle || meta.piece || titleFromFilename(fullPath)).replace(/\s+/g, ' ').trim().slice(0, 350);
        const year = (meta.composed_start || meta.year || '').slice(0, 40);
        const instr = [meta.staff_1_instrument, meta.staff_2_instrument].filter(Boolean).join('; ') || instruments;
        const id = createHash('sha256').update(`${source}/${relPath}`).digest('hex').slice(0, 32);
        const indexed = indexMusic({
          id,
          title,
          movement_title: (meta.movementTitle || '').slice(0, 350),
          composer: (meta.composer || composer).slice(0, 350),
          arranger: (meta.arranger || '').slice(0, 350),
          instruments: instr.slice(0, 350),
          year,
          musical_key: keyFromSignature(meta.KeySig),
          opus: '',
          work_number: (meta.workNumber || '').slice(0, 100),
          era: era.slice(0, 100),
          time_signatures: timeSigFromRaw(meta.TimeSig),
          license_conflict: 'false',
          source,
          license,
        });
        records.push({ ...indexed, mxl });
      } catch (error) {
        failed++;
        console.error(`Failed ${relPath}: ${error.message.split('\n')[0]}`);
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, files.length)) }, worker));
  if (!records.length) {
    throw new Error('No clean score records could be prepared.');
  }

  const schema = await readFile(new URL('../src/archive-schema.sql', import.meta.url), 'utf8');
  await client.query('BEGIN');
  try {
    await client.query("SELECT pg_advisory_xact_lock(hashtext('chorale-online:archive-import'))");
    await client.query(schema);
    await client.query('ALTER TABLE archive_score ADD COLUMN IF NOT EXISTS row_num integer');
    await client.query("ALTER TABLE archive_score ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT ''");
    await client.query("ALTER TABLE archive_score ADD COLUMN IF NOT EXISTS license text NOT NULL DEFAULT ''");
    await client.query('CREATE UNIQUE INDEX IF NOT EXISTS archive_score_row_num_idx ON archive_score (row_num) WHERE row_num IS NOT NULL');

    // Widen archive_info.source check on existing databases to allow 'mixed' alongside 'openmusic'/'pdmx'.
    await client.query('ALTER TABLE archive_info DROP CONSTRAINT IF EXISTS archive_info_source_check');
    await client.query("ALTER TABLE archive_info ADD CONSTRAINT archive_info_source_check CHECK (source IN ('openmusic', 'pdmx', 'mixed'))");

    const { rows: [maxRow] } = await client.query('SELECT COALESCE(max(row_num), 0)::int AS max_rn FROM archive_score');
    let nextRowNum = maxRow.max_rn + 1;
    let upserted = 0;
    let filesStored = 0;

    for (const rec of records) {
      const { rows: [existing] } = await client.query('SELECT row_num FROM archive_score WHERE id = $1', [rec.id]);
      const rowNum = existing?.row_num ?? nextRowNum++;
      await client.query(`
        INSERT INTO archive_score (
          id, title, movement_title, composer, arranger, instruments, year, musical_key,
          opus, work_number, era, time_signatures, license_conflict, source, license, search_text, row_num
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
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
          license_conflict = 'false',
          source = EXCLUDED.source,
          license = EXCLUDED.license,
          search_text = EXCLUDED.search_text
      `, [
        rec.id, rec.title, rec.movement_title, rec.composer, rec.arranger, rec.instruments,
        rec.year, rec.musical_key, rec.opus, rec.work_number, rec.era, rec.time_signatures,
        'false', rec.source, rec.license, rec.search_text, rowNum,
      ]);
      upserted++;
      const res = await client.query(`
        INSERT INTO archive_score_file (id, mxl) VALUES ($1, $2)
        ON CONFLICT (id) DO UPDATE SET mxl = EXCLUDED.mxl
      `, [rec.id, rec.mxl]);
      filesStored += res.rowCount ?? 0;
    }

    // Recompute archive_info and archive_term strictly from non-conflicting archive_score rows.
    const { rows: [stats] } = await client.query(`
      SELECT count(*)::int AS count, avg(document_length)::double precision AS average_length
      FROM archive_score
      WHERE license_conflict <> 'true'
    `);
    const { rows: [existingInfo] } = await client.query('SELECT source FROM archive_info');
    const infoSource = existingInfo?.source && existingInfo.source !== source
      ? (['openmusic', 'pdmx'].includes(existingInfo.source) ? existingInfo.source : 'mixed')
      : 'openmusic';

    await client.query('TRUNCATE archive_term, archive_info');
    await client.query(
      'INSERT INTO archive_info (source, count, average_length) VALUES ($1, $2, $3)',
      [infoSource, stats.count, stats.average_length],
    );
    await client.query(`
      INSERT INTO archive_term (term, document_count)
      SELECT word, ndoc FROM ts_stat('SELECT document FROM archive_score WHERE license_conflict <> ''true''')
    `);
    await client.query('ANALYZE archive_score');
    await client.query('ANALYZE archive_term');
    await client.query('ANALYZE archive_score_file');
    await client.query('COMMIT');
    return {
      source,
      license,
      scanned: files.length,
      converted,
      upserted,
      filesStored,
      failed,
      skippedOversize,
      totalCount: stats.count,
      averageLength: stats.average_length,
    };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}

async function main() {
  const { values } = parseArgs({
    options: {
      dir: { type: 'string' },
      subdir: { type: 'string', default: '' },
      source: { type: 'string' },
      license: { type: 'string' },
      'verify-license-file': { type: 'string' },
      composer: { type: 'string', default: '' },
      instruments: { type: 'string', default: '' },
      era: { type: 'string', default: '' },
      'mxl-cache': { type: 'string' },
      converter: { type: 'string', default: 'mscore' },
      'metadata-tsv': { type: 'string', default: '' },
      limit: { type: 'string' },
      concurrency: { type: 'string', default: '4' },
    },
  });
  if (!values.dir || !values.source || !values.license || !values['verify-license-file']) {
    throw new Error(
      'Usage: npm run import:corpus -- --dir <path> --source <name> --license <spdx> --verify-license-file <relpath> [--subdir <subpath>] [--metadata-tsv <file>] [--composer <name>] [--era <era>]',
    );
  }
  if (!process.env.DATABASE_URL) throw new Error('Set DATABASE_URL to the Postgres database before importing.');
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  try {
    await client.connect();
    const summary = await importCleanCorpus(client, {
      dir: values.dir,
      subdir: values.subdir,
      source: values.source,
      license: values.license,
      verifyLicenseFile: values['verify-license-file'],
      composer: values.composer,
      instruments: values.instruments,
      era: values.era,
      mxlCache: values['mxl-cache'],
      converter: values.converter,
      metadataTsv: values['metadata-tsv'],
      limit: values.limit ? Number.parseInt(values.limit, 10) : Infinity,
      concurrency: Number.parseInt(values.concurrency, 10) || 4,
    });
    console.log(JSON.stringify(summary, null, 2));
  } finally {
    await client.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => { console.error(error.message); process.exitCode = 1; });
}
