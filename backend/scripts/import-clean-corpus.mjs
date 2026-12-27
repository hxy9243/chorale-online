import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, stat } from 'node:fs/promises';
import { basename, extname, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs, promisify } from 'node:util';
import JSZip from 'jszip';
import pg from 'pg';
import { indexMusic } from '../src/music-search.mjs';

const execFileAsync = promisify(execFile);
const scoreExtensions = new Set(['.mxl', '.mscx', '.mscz', '.musicxml', '.xml']);
const maxMxlBytes = 2_000_000;

async function collectFiles(dir, extensions = scoreExtensions, out = []) {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      await collectFiles(full, extensions, out);
    } else if (extensions.has(extname(entry.name).toLowerCase())) {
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

function decodeXmlEntities(text) {
  return String(text ?? '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function tagText(xml, tagName) {
  const m = xml.match(new RegExp(`<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)</${tagName}>`, 'i'));
  return m ? decodeXmlEntities(m[1].replace(/<[^>]+>/g, '')) : '';
}

function keyFromFifthsAndMode(fifthsRaw, modeRaw) {
  const fifths = Number(fifthsRaw);
  if (!Number.isInteger(fifths) || fifths < -7 || fifths > 7) return '';
  const major = {
    '-7': 'Cb', '-6': 'Gb', '-5': 'Db', '-4': 'Ab', '-3': 'Eb', '-2': 'Bb', '-1': 'F',
    '0': 'C', '1': 'G', '2': 'D', '3': 'A', '4': 'E', '5': 'B', '6': 'F#', '7': 'C#',
  };
  const minor = {
    '-7': 'Ab', '-6': 'Eb', '-5': 'Bb', '-4': 'F', '-3': 'C', '-2': 'G', '-1': 'D',
    '0': 'A', '1': 'E', '2': 'B', '3': 'F#', '4': 'C#', '5': 'G#', '6': 'D#', '7': 'A#',
  };
  const mode = String(modeRaw ?? '').toLowerCase();
  if (mode === 'minor' && minor[String(fifths)]) return `${minor[String(fifths)]} minor`;
  return major[String(fifths)] ? `${major[String(fifths)]} major` : '';
}

async function readMxlMetadata(mxlBuffer) {
  try {
    const zip = await JSZip.loadAsync(mxlBuffer);
    let scorePath = null;
    const containerFile = zip.file('META-INF/container.xml');
    if (containerFile) {
      const containerXml = await containerFile.async('string');
      const rootfileMatch = containerXml.match(/<rootfile[^>]*full-path="([^"]+)"/i);
      scorePath = rootfileMatch?.[1] || null;
    }
    if (!scorePath || !zip.file(scorePath)) {
      scorePath = Object.keys(zip.files).find((name) => /\.(musicxml|xml)$/i.test(name) && !name.startsWith('META-INF/')) ?? null;
    }
    if (!scorePath) return {};
    const xml = (await zip.file(scorePath).async('string')).slice(0, 64_000);
    const workBlock = xml.match(/<work(?:\s[^>]*)?>([\s\S]*?)<\/work>/i)?.[1] ?? '';
    const idBlock = xml.match(/<identification(?:\s[^>]*)?>([\s\S]*?)<\/identification>/i)?.[1] ?? '';
    let composer = '';
    let arranger = '';
    for (const m of idBlock.matchAll(/<creator(?:\s+[^>]*type="([^"]+)")?[^>]*>([\s\S]*?)<\/creator>/gi)) {
      const type = (m[1] || '').toLowerCase();
      const text = decodeXmlEntities(m[2].replace(/<[^>]+>/g, ''));
      if (!text) continue;
      if (type === 'composer' && !composer) composer = text;
      else if (type === 'arranger' && !arranger) arranger = text;
    }
    const partNames = [];
    for (const m of xml.matchAll(/<score-part(?:\s[^>]*)?>([\s\S]*?)<\/score-part>/gi)) {
      const name = tagText(m[1], 'part-name');
      if (name && !partNames.includes(name)) partNames.push(name);
    }
    const keyBlock = xml.match(/<key(?:\s[^>]*)?>([\s\S]*?)<\/key>/i)?.[1] ?? '';
    const fifths = tagText(keyBlock, 'fifths');
    const mode = tagText(keyBlock, 'mode');
    const timeBlock = xml.match(/<time(?:\s[^>]*)?>([\s\S]*?)<\/time>/i)?.[1] ?? '';
    const beats = tagText(timeBlock, 'beats');
    const beatType = tagText(timeBlock, 'beat-type');
    return {
      workTitle: tagText(workBlock, 'work-title'),
      workNumber: tagText(workBlock, 'work-number'),
      movementTitle: tagText(xml, 'movement-title'),
      composer,
      arranger,
      instruments: partNames.join('; '),
      musicalKey: fifths !== '' ? keyFromFifthsAndMode(fifths, mode) : '',
      timeSig: beats && beatType ? `${beats}/${beatType}` : '',
    };
  } catch {
    return {};
  }
}

async function detectGitHead(dir) {
  try {
    const { stdout } = await execFileAsync('git', ['-C', dir, 'rev-parse', 'HEAD'], { timeout: 5_000 });
    return stdout.trim();
  } catch {
    return '';
  }
}

async function packMusicXmlToMxl(xmlBuffer) {
  const zip = new JSZip();
  zip.file('META-INF/container.xml',
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<container><rootfiles><rootfile full-path="score.musicxml"/></rootfiles></container>\n');
  zip.file('score.musicxml', xmlBuffer);
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 6 } });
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
  sourceUrl = '',
  sourceRef = '',
  licenseUrl = '',
  attribution = '',
  verifyLicenseFile,
  composer = '',
  instruments = '',
  era = '',
  mxlCache,
  converter = 'mscore',
  metadataTsv = '',
  extensions = null,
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
  const allowedExtensions = extensions?.length
    ? new Set(extensions.map((ext) => (ext.startsWith('.') ? ext : `.${ext}`).toLowerCase()))
    : scoreExtensions;
  const files = (await collectFiles(scanDir, allowedExtensions)).slice(0, limit);
  const cacheRoot = resolve(mxlCache || join(rootDir, '.mxl-cache'));
  const tsvMap = await readTsvMetadata(metadataTsv ? resolve(rootDir, metadataTsv) : '');
  const resolvedSourceRef = sourceRef || await detectGitHead(rootDir);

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
        let mxl;
        if (ext === '.musicxml' || ext === '.xml') {
          const xmlBuf = await readFile(fullPath);
          if (!xmlBuf.length) {
            skippedOversize++;
            continue;
          }
          mxl = await packMusicXmlToMxl(xmlBuf);
        } else {
          if (ext === '.mscx' || ext === '.mscz') {
            const target = join(cacheRoot, relPath.replace(/\.(mscx|mscz)$/i, '.mxl'));
            const existed = existsSync(target);
            mxlPath = await convertToMxl(fullPath, target, converter);
            if (!existed) converted++;
          }
          mxl = await readFile(mxlPath);
        }
        if (!mxl.length || mxl.length > maxMxlBytes) {
          skippedOversize++;
          continue;
        }
        const tsvMeta = tsvMap.get(relPath) ?? tsvMap.get(basename(fullPath, ext)) ?? {};
        const xmlMeta = (tsvMeta.workTitle && tsvMeta.composer && tsvMeta.musical_key && tsvMeta.time_signatures)
          ? {}
          : await readMxlMetadata(mxl);
        const title = (tsvMeta.workTitle || tsvMeta.piece || xmlMeta.workTitle || titleFromFilename(fullPath))
          .replace(/\s+/g, ' ').trim().slice(0, 350);
        const movementTitle = (tsvMeta.movementTitle || xmlMeta.movementTitle || '').slice(0, 350);
        const resolvedComposer = (tsvMeta.composer || xmlMeta.composer || composer).slice(0, 350);
        const resolvedArranger = (tsvMeta.arranger || xmlMeta.arranger || '').slice(0, 350);
        const year = (tsvMeta.composed_start || tsvMeta.year || '').slice(0, 40);
        const instr = tsvMeta.instruments
          || [tsvMeta.staff_1_instrument, tsvMeta.staff_2_instrument].filter(Boolean).join('; ')
          || xmlMeta.instruments
          || instruments;
        const musicalKey = tsvMeta.musical_key || keyFromSignature(tsvMeta.KeySig) || xmlMeta.musicalKey || '';
        const timeSig = tsvMeta.time_signatures || timeSigFromRaw(tsvMeta.TimeSig) || xmlMeta.timeSig || '';
        const workNumber = (tsvMeta.workNumber || xmlMeta.workNumber || '').slice(0, 100);
        const opus = (tsvMeta.opus || '').slice(0, 100);
        const resolvedEra = (tsvMeta.era || era || '').slice(0, 100);
        const id = createHash('sha256').update(`${source}/${relPath}`).digest('hex').slice(0, 32);
        const indexed = indexMusic({
          id,
          title,
          movement_title: movementTitle,
          composer: resolvedComposer,
          arranger: resolvedArranger,
          instruments: instr.slice(0, 350),
          year,
          musical_key: musicalKey,
          opus,
          work_number: workNumber,
          era: resolvedEra,
          time_signatures: timeSig,
          license_conflict: 'false',
          source,
          license,
          source_url: sourceUrl,
          source_ref: resolvedSourceRef,
          source_path: relPath,
          license_url: licenseUrl,
          attribution,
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
    await client.query("ALTER TABLE archive_score ADD COLUMN IF NOT EXISTS source_url text NOT NULL DEFAULT ''");
    await client.query("ALTER TABLE archive_score ADD COLUMN IF NOT EXISTS source_ref text NOT NULL DEFAULT ''");
    await client.query("ALTER TABLE archive_score ADD COLUMN IF NOT EXISTS source_path text NOT NULL DEFAULT ''");
    await client.query("ALTER TABLE archive_score ADD COLUMN IF NOT EXISTS license_url text NOT NULL DEFAULT ''");
    await client.query("ALTER TABLE archive_score ADD COLUMN IF NOT EXISTS attribution text NOT NULL DEFAULT ''");
    await client.query('ALTER TABLE archive_score ADD COLUMN IF NOT EXISTS imported_at timestamptz');
    await client.query('CREATE UNIQUE INDEX IF NOT EXISTS archive_score_row_num_idx ON archive_score (row_num) WHERE row_num IS NOT NULL');

    // Widen archive_info.source check on existing databases to allow 'mixed' and 'curated'.
    await client.query('ALTER TABLE archive_info DROP CONSTRAINT IF EXISTS archive_info_source_check');
    await client.query("ALTER TABLE archive_info ADD CONSTRAINT archive_info_source_check CHECK (source IN ('openmusic', 'pdmx', 'mixed', 'curated'))");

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
          opus, work_number, era, time_signatures, license_conflict, source, license,
          source_url, source_ref, source_path, license_url, attribution, imported_at,
          search_text, row_num
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,now(),$21,$22)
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
          source_url = EXCLUDED.source_url,
          source_ref = EXCLUDED.source_ref,
          source_path = EXCLUDED.source_path,
          license_url = EXCLUDED.license_url,
          attribution = EXCLUDED.attribution,
          imported_at = now(),
          search_text = EXCLUDED.search_text
      `, [
        rec.id, rec.title, rec.movement_title, rec.composer, rec.arranger, rec.instruments,
        rec.year, rec.musical_key, rec.opus, rec.work_number, rec.era, rec.time_signatures,
        'false', rec.source, rec.license,
        rec.source_url, rec.source_ref, rec.source_path, rec.license_url, rec.attribution,
        rec.search_text, rowNum,
      ]);
      upserted++;
      const res = await client.query(`
        INSERT INTO archive_score_file (id, mxl) VALUES ($1, $2)
        ON CONFLICT (id) DO UPDATE SET mxl = EXCLUDED.mxl
      `, [rec.id, rec.mxl]);
      filesStored += res.rowCount ?? 0;
    }

    // Compact row_num densely over non-conflicting rows so random() sampling hits every record.
    await client.query('UPDATE archive_score SET row_num = NULL WHERE row_num IS NOT NULL');
    await client.query(`
      WITH ranked AS (
        SELECT id, row_number() OVER (ORDER BY id)::int AS rn
        FROM archive_score
        WHERE license_conflict <> 'true'
      )
      UPDATE archive_score s
      SET row_num = ranked.rn
      FROM ranked
      WHERE s.id = ranked.id
    `);

    // Recompute archive_info and archive_term strictly from non-conflicting archive_score rows.
    const { rows: [stats] } = await client.query(`
      SELECT count(*)::int AS count, avg(document_length)::double precision AS average_length
      FROM archive_score
      WHERE license_conflict <> 'true'
    `);
    const { rows: sources } = await client.query(`
      SELECT DISTINCT source FROM archive_score WHERE license_conflict <> 'true'
    `);
    const distinctSources = sources.map((r) => r.source).filter(Boolean);
    const infoSource = distinctSources.length > 1
      ? 'mixed'
      : (distinctSources[0] === 'openmusic' || distinctSources[0] === 'pdmx')
        ? distinctSources[0]
        : 'curated';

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
      sourceUrl,
      sourceRef: resolvedSourceRef,
      licenseUrl,
      infoSource,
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
      'source-url': { type: 'string', default: '' },
      'source-ref': { type: 'string', default: '' },
      'license-url': { type: 'string', default: '' },
      attribution: { type: 'string', default: '' },
      'verify-license-file': { type: 'string' },
      composer: { type: 'string', default: '' },
      instruments: { type: 'string', default: '' },
      era: { type: 'string', default: '' },
      'mxl-cache': { type: 'string' },
      converter: { type: 'string', default: 'mscore' },
      'metadata-tsv': { type: 'string', default: '' },
      extensions: { type: 'string', default: '' },
      limit: { type: 'string' },
      concurrency: { type: 'string', default: '4' },
    },
  });
  if (!values.dir || !values.source || !values.license || !values['verify-license-file']) {
    throw new Error(
      'Usage: npm run import:corpus -- --dir <path> --source <name> --license <spdx> --verify-license-file <relpath> [--source-url <url>] [--source-ref <sha>] [--license-url <url>] [--attribution <text>] [--subdir <subpath>] [--metadata-tsv <file>] [--composer <name>] [--era <era>]',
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
      sourceUrl: values['source-url'],
      sourceRef: values['source-ref'],
      licenseUrl: values['license-url'],
      attribution: values.attribution,
      verifyLicenseFile: values['verify-license-file'],
      composer: values.composer,
      instruments: values.instruments,
      era: values.era,
      mxlCache: values['mxl-cache'],
      converter: values.converter,
      metadataTsv: values['metadata-tsv'],
      extensions: values.extensions ? values.extensions.split(',').map((s) => s.trim()).filter(Boolean) : null,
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
