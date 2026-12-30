import assert from 'node:assert/strict';
import {
  appendFileSync,
  closeSync,
  createReadStream,
  existsSync,
  ftruncateSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import readline from 'node:readline';
import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { pathToFileURL } from 'node:url';
import { DOMParser as LinkedomParser, parseHTML } from 'linkedom';
import pg from 'pg';

const isChildProcess = process.argv[2] === '--child';
const selfPath = fileURLToPath(import.meta.url);

function parseArgs(argv) {
  const args = {
    out: process.env.CHORALE_AUDIT_OUT ?? '/home/kevin/Workspace/chorale-online/.state/alignment-sweep-full-2026-12-29',
    scoreRoot: process.env.CHORALE_SCORE_ROOT ?? '/home/kevin/Workspace/chorale/.agents/worktrees/volta-validation',
    workers: Number(process.env.CHORALE_AUDIT_WORKERS ?? 10),
    batch: Number(process.env.CHORALE_AUDIT_BATCH ?? 200),
    timeoutMs: Number(process.env.CHORALE_AUDIT_TIMEOUT_MS ?? 90000),
    maxHeapMb: Number(process.env.CHORALE_AUDIT_MAX_HEAP_MB ?? 1024),
    recycleEvery: Number(process.env.CHORALE_AUDIT_RECYCLE_EVERY ?? 500),
    source: process.env.CHORALE_AUDIT_SOURCE || undefined,
    limit: process.env.CHORALE_AUDIT_LIMIT ? Number(process.env.CHORALE_AUDIT_LIMIT) : undefined,
    retryErrors: false,
    fresh: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`Missing value for ${a}`);
      return v;
    };
    if (a === '--out') args.out = next();
    else if (a === '--score-root') args.scoreRoot = next();
    else if (a === '--workers') args.workers = Number(next());
    else if (a === '--batch') args.batch = Number(next());
    else if (a === '--timeout-ms') args.timeoutMs = Number(next());
    else if (a === '--max-heap-mb') args.maxHeapMb = Number(next());
    else if (a === '--recycle-every') args.recycleEvery = Number(next());
    else if (a === '--source') args.source = next();
    else if (a === '--limit') args.limit = Number(next());
    else if (a === '--retry-errors') args.retryErrors = true;
    else if (a === '--fresh') args.fresh = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  assert.ok(Number.isInteger(args.workers) && args.workers >= 1 && args.workers <= 16, 'workers must be 1..16');
  assert.ok(Number.isInteger(args.batch) && args.batch >= 1 && args.batch <= 2000, 'batch must be 1..2000');
  assert.ok(Number.isFinite(args.timeoutMs) && args.timeoutMs >= 5000, 'timeout-ms must be >= 5000');
  assert.ok(Number.isInteger(args.maxHeapMb) && args.maxHeapMb >= 256, 'max-heap-mb must be >= 256');
  assert.ok(Number.isInteger(args.recycleEvery) && args.recycleEvery >= 10, 'recycle-every must be >= 10');
  return args;
}

const errorText = (err) => String(err?.message ?? err).replace(/\s+/g, ' ').trim().slice(0, 220);

function summarizeIssues(issues = []) {
  const counts = {};
  for (const issue of issues) {
    counts[issue.code] = (counts[issue.code] ?? 0) + 1;
  }
  return counts;
}

function fastCountSourceMeasures(xml) {
  if (!xml) return undefined;
  const isPartwise = xml.includes('<score-partwise');
  if (isPartwise) {
    // Strip XML comments only if present (rare).
    const clean = xml.includes('<!--') ? xml.replace(/<!--[\s\S]*?-->/g, '') : xml;
    const chunks = clean.split(/<part\s+[^>]*\bid\s*=/);
    if (chunks.length < 2) return undefined;
    let max = 0;
    for (let i = 1; i < chunks.length; i++) {
      const endIdx = chunks[i].indexOf('</part>');
      const body = endIdx >= 0 ? chunks[i].slice(0, endIdx) : chunks[i];
      const matches = body.match(/<measure\b/g);
      if (matches && matches.length > max) max = matches.length;
    }
    return max || undefined;
  }
  if (xml.includes('<score-timewise')) {
    const clean = xml.includes('<!--') ? xml.replace(/<!--[\s\S]*?-->/g, '') : xml;
    const matches = clean.match(/<measure\b/g);
    return matches?.length || undefined;
  }
  return undefined;
}

function atomicWriteJson(filePath, data) {
  const tmp = `${filePath}.tmp`;
  writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n');
  renameSync(tmp, filePath);
}

function emptyStats() {
  return {
    total: 0,
    completed: 0,
    resumed: 0,
    sessionCompleted: 0,
    noFile: 0,
    ok: 0,
    failed: 0,
    errors: 0,
    freshParserErrorScores: 0,
    cachedCompared: 0,
    cachedFailed: 0,
    cachedOnlyFailed: 0,
    freshIssueScores: {},
    freshIssueTotals: {},
    cachedIssueScores: {},
    cachedIssueTotals: {},
    bySource: {},
    errorBuckets: {},
  };
}

function bucketError(msg) {
  if (!msg) return 'unknown';
  if (/out of memory|heap|allocation failed/i.test(msg)) return 'OOM';
  if (/exceeded .* seconds|timeout/i.test(msg)) return 'TIMEOUT';
  if (/Worker exited/i.test(msg)) return 'WORKER_EXIT';
  if (/Failed to convert MusicXML/i.test(msg)) return 'MUSICXML_CONVERT';
  if (/No ABC tune/i.test(msg)) return 'NO_ABC_TUNE';
  if (/Expected a valid MusicXML/i.test(msg)) return 'INVALID_MUSICXML';
  return msg.slice(0, 60);
}

function recordToStats(stats, rec) {
  stats.completed++;
  const srcKey = rec.src || 'unknown';
  const src = (stats.bySource[srcKey] ??= { total: 0, ok: 0, failed: 0, errors: 0, parserErrorScores: 0 });
  src.total++;

  if (rec.noFile) {
    stats.noFile++;
    return;
  }
  const hasErr = Boolean(rec.err);
  if (hasErr) {
    stats.errors++;
    src.errors++;
    const b = bucketError(rec.err);
    stats.errorBuckets[b] = (stats.errorBuckets[b] ?? 0) + 1;
  } else if (rec.ok === true) {
    stats.ok++;
    src.ok++;
  } else if (rec.ok === false) {
    stats.failed++;
    src.failed++;
  }

  if (rec.ew > 0) {
    stats.freshParserErrorScores++;
    src.parserErrorScores++;
  }
  if (rec.ic) {
    for (const [code, count] of Object.entries(rec.ic)) {
      stats.freshIssueScores[code] = (stats.freshIssueScores[code] ?? 0) + 1;
      stats.freshIssueTotals[code] = (stats.freshIssueTotals[code] ?? 0) + count;
    }
  }
  if (rec.cached) {
    stats.cachedCompared++;
    if (rec.cached.ok === false) {
      stats.cachedFailed++;
      if (rec.ok === true) stats.cachedOnlyFailed++;
    }
    if (rec.cached.ic) {
      for (const [code, count] of Object.entries(rec.cached.ic)) {
        stats.cachedIssueScores[code] = (stats.cachedIssueScores[code] ?? 0) + 1;
        stats.cachedIssueTotals[code] = (stats.cachedIssueTotals[code] ?? 0) + count;
      }
    }
  }
}

async function loadExistingRecords(recordsPath, retryErrors) {
  const doneIds = new Set();
  const stats = emptyStats();
  if (!existsSync(recordsPath)) return { doneIds, stats, keptLines: 0, truncatedBytes: 0, droppedErrors: 0 };

  // Detect any partial trailing line without loading entire file into RAM.
  const fileSize = statSync(recordsPath).size;
  let validBytes = 0;
  let truncatedBytes = 0;
  let droppedErrors = 0;
  let badLines = 0;
  let lastLineBad = false;
  const keptForRewrite = retryErrors ? [] : null;

  const stream = createReadStream(recordsPath, { encoding: 'utf8' });
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
  for await (const rawLine of rl) {
    if (!rawLine) {
      validBytes += 1;
      lastLineBad = false;
      continue;
    }
    let rec;
    try {
      rec = JSON.parse(rawLine);
    } catch {
      badLines++;
      lastLineBad = true;
      continue;
    }
    lastLineBad = false;
    validBytes += Buffer.byteLength(rawLine, 'utf8') + 1;
    if (!rec?.id) continue;
    if (doneIds.has(rec.id)) continue;
    if (retryErrors && rec.err) {
      droppedErrors++;
      continue;
    }
    doneIds.add(rec.id);
    recordToStats(stats, rec);
    if (keptForRewrite) keptForRewrite.push(rawLine);
  }
  stats.resumed = doneIds.size;

  // Truncate only when the very last line is incomplete/corrupt.
  if (fileSize > 0 && validBytes < fileSize && !retryErrors && lastLineBad && badLines === 1) {
    const fd = openSync(recordsPath, 'r+');
    try {
      truncatedBytes = fileSize - validBytes;
      ftruncateSync(fd, validBytes);
    } finally {
      closeSync(fd);
    }
  } else if (retryErrors && droppedErrors > 0) {
    const tmp = `${recordsPath}.compact.tmp`;
    writeFileSync(tmp, keptForRewrite.length ? keptForRewrite.join('\n') + '\n' : '');
    renameSync(tmp, recordsPath);
  }

  return { doneIds, stats, keptLines: doneIds.size, truncatedBytes, droppedErrors };
}

if (!isChildProcess) {
  const args = parseArgs(process.argv.slice(2));
  assert.ok(process.env.DATABASE_URL, 'DATABASE_URL is required');
  mkdirSync(args.out, { recursive: true });

  const recordsPath = join(args.out, 'records.jsonl');
  const errorsPath = join(args.out, 'errors.jsonl');
  const progressPath = join(args.out, 'progress.json');
  const summaryPath = join(args.out, 'summary.json');
  const pidPath = join(args.out, 'sweep.pid');

  writeFileSync(pidPath, `${process.pid}\n`);

  if (args.fresh) {
    if (existsSync(recordsPath)) writeFileSync(recordsPath, '');
    if (existsSync(errorsPath)) writeFileSync(errorsPath, '');
  }

  const { doneIds, stats, truncatedBytes, droppedErrors } = args.fresh
    ? { doneIds: new Set(), stats: emptyStats(), truncatedBytes: 0, droppedErrors: 0 }
    : await loadExistingRecords(recordsPath, args.retryErrors);

  if (args.fresh && !existsSync(recordsPath)) writeFileSync(recordsPath, '');
  if (!existsSync(errorsPath)) writeFileSync(errorsPath, '');

  const whereParts = ["s.license_conflict IS DISTINCT FROM 'true'"];
  const baseParams = [];
  if (args.source) {
    baseParams.push(args.source);
    whereParts.push(`s.source = $${baseParams.length}`);
  }
  const whereSql = whereParts.join(' AND ');

  const pool = new pg.Pool({
    connectionString: process.env.DATABASE_URL,
    options: '-c default_transaction_read_only=on',
    max: 2,
    connectionTimeoutMillis: 15000,
    statement_timeout: 60000,
  });

  const { rows: [{ cnt }] } = await pool.query(
    `SELECT count(*)::int AS cnt FROM archive_score s WHERE ${whereSql}`,
    baseParams,
  );
  const targetTotal = args.limit ? Math.min(cnt, args.limit) : cnt;
  stats.total = targetTotal;

  console.log(
    `[sweep] pid=${process.pid} out=${args.out} total=${targetTotal} resumed=${stats.resumed} ` +
    `droppedErrors=${droppedErrors} truncatedBytes=${truncatedBytes} workers=${args.workers} ` +
    `recycleEvery=${args.recycleEvery} timeoutMs=${args.timeoutMs} source=${args.source ?? 'ALL'}`,
  );

  const startedAt = new Date().toISOString();
  const startedMs = Date.now();
  let lastProgressMs = 0;
  let lastProgressCount = stats.completed;
  let stopping = false;
  let bufferLines = [];
  let errorLines = [];

  const flushBuffers = () => {
    if (bufferLines.length) {
      appendFileSync(recordsPath, bufferLines.join('\n') + '\n');
      bufferLines = [];
    }
    if (errorLines.length) {
      appendFileSync(errorsPath, errorLines.join('\n') + '\n');
      errorLines = [];
    }
  };

  const buildSnapshot = (status) => {
    const elapsedSec = Math.max(0.001, (Date.now() - startedMs) / 1000);
    const rate = stats.sessionCompleted / elapsedSec;
    const remaining = Math.max(0, stats.total - stats.completed);
    const etaSec = rate > 0 ? Math.round(remaining / rate) : null;
    const mem = process.memoryUsage();
    return {
      status,
      pid: process.pid,
      startedAt,
      updatedAt: new Date().toISOString(),
      outDir: args.out,
      scoreRoot: args.scoreRoot,
      source: args.source ?? 'ALL',
      workers: args.workers,
      sessionSeconds: Math.round(elapsedSec),
      ratePerSec: Number(rate.toFixed(2)),
      remaining,
      etaSeconds: etaSec,
      mainRssMB: Math.round(mem.rss / 1e6),
      ...stats,
    };
  };

  const writeProgress = (status = 'running', force = false) => {
    const now = Date.now();
    if (!force && now - lastProgressMs < 15000 && stats.completed - lastProgressCount < 1000) return;
    flushBuffers();
    lastProgressMs = now;
    lastProgressCount = stats.completed;
    const snap = buildSnapshot(status);
    atomicWriteJson(progressPath, snap);
    const pct = stats.total ? ((stats.completed / stats.total) * 100).toFixed(2) : '100.00';
    const etaMin = snap.etaSeconds != null ? `${(snap.etaSeconds / 60).toFixed(1)}m` : '?';
    console.log(
      `[${snap.updatedAt}] ${stats.completed}/${stats.total} (${pct}%) ` +
      `rate=${snap.ratePerSec}/s eta=${etaMin} ok=${stats.ok} fail=${stats.failed} err=${stats.errors} ` +
      `parseWarn=${stats.freshParserErrorScores} mainRss=${snap.mainRssMB}MB`,
    );
  };

  const saveRecord = (rec) => {
    if (doneIds.has(rec.id)) return;
    doneIds.add(rec.id);
    stats.sessionCompleted++;
    recordToStats(stats, rec);
    const line = JSON.stringify(rec);
    bufferLines.push(line);
    if (rec.err) errorLines.push(line);
    if (bufferLines.length >= 25) flushBuffers();
    writeProgress('running', false);
  };

  // Prefetch queue using row_num keyset pagination (avoids loading 225K BLOBs into RAM).
  let lastRowNum = 0;
  let scanned = 0;
  let exhausted = false;
  let fetching = null;
  const metaQueue = [];
  const fileQueue = [];
  const FILE_QUEUE_TARGET = args.workers * 3;

  const refillMeta = async () => {
    if (exhausted || stopping) return;
    if (args.limit && scanned >= args.limit) {
      exhausted = true;
      return;
    }
    const fetchLimit = args.limit ? Math.min(500, args.limit - scanned) : 500;
    const params = [...baseParams, lastRowNum, fetchLimit];
    const { rows } = await pool.query(
      `SELECT s.row_num, s.id, s.source, left(s.title, 160) AS title, f.id IS NOT NULL AS playable
       FROM archive_score s
       LEFT JOIN archive_score_file f USING (id)
       WHERE ${whereSql} AND s.row_num > $${params.length - 1}
       ORDER BY s.row_num
       LIMIT $${params.length}`,
      params,
    );
    if (!rows.length) {
      exhausted = true;
      return;
    }
    for (const row of rows) {
      lastRowNum = row.row_num;
      scanned++;
      if (doneIds.has(row.id)) continue;
      if (!row.playable) {
        saveRecord({ r: row.row_num, id: row.id, src: row.source, title: row.title, noFile: true });
        continue;
      }
      metaQueue.push(row);
    }
  };

  const refillFiles = async () => {
    while (!stopping && fileQueue.length < FILE_QUEUE_TARGET) {
      if (metaQueue.length === 0) {
        await refillMeta();
        if (metaQueue.length === 0 && exhausted) return;
        continue;
      }
      const chunk = metaQueue.splice(0, Math.min(args.batch, metaQueue.length));
      const ids = chunk.map((c) => c.id);
      const { rows } = await pool.query(
        'SELECT id, mxl, abc FROM archive_score_file WHERE id = ANY($1::text[])',
        [ids],
      );
      const byId = new Map(rows.map((r) => [r.id, r]));
      for (const meta of chunk) {
        const file = byId.get(meta.id);
        if (!file?.mxl) {
          saveRecord({ r: meta.row_num, id: meta.id, src: meta.source, title: meta.title, err: 'No MusicXML file' });
          continue;
        }
        fileQueue.push({
          r: meta.row_num,
          id: meta.id,
          src: meta.source,
          title: meta.title,
          mxl: file.mxl,
          abc: file.abc ?? undefined,
        });
      }
    }
  };

  const takeNext = async () => {
    while (!stopping) {
      if (fileQueue.length > 0) {
        const item = fileQueue.shift();
        // Kick off background prefetch when queue drops low.
        if (fileQueue.length < Math.max(4, args.workers) && !fetching && !exhausted) {
          fetching = refillFiles().finally(() => { fetching = null; });
        }
        return item;
      }
      if (exhausted && metaQueue.length === 0 && !fetching) return null;
      if (!fetching) {
        fetching = refillFiles().finally(() => { fetching = null; });
      }
      await fetching;
    }
    return null;
  };

  const onSignal = (sig) => {
    if (stopping) return;
    stopping = true;
    console.log(`[sweep] Caught ${sig}; draining in-flight workers and checkpointing...`);
    setTimeout(() => {
      for (const w of activeWorkers) {
        try { w.kill('SIGKILL'); } catch {}
      }
    }, 5000).unref();
  };
  process.on('SIGINT', () => onSignal('SIGINT'));
  process.on('SIGTERM', () => onSignal('SIGTERM'));

  writeProgress('running', true);

  // Child-process pool: full OS memory/crash isolation so V8 fatal OOM/SIGABRT
  // in one worker never kills the coordinator or loses sibling work.
  const activeWorkers = new Set();
  const runSlot = (slotIdx) => new Promise((resolve) => {
    let current = null;
    let watchdog = null;
    let child = null;
    let processedInWorker = 0;

    const killChild = (proc) => {
      if (!proc) return;
      try { proc.kill('SIGKILL'); } catch {}
    };

    const startWorker = () => {
      if (stopping) return resolve();
      processedInWorker = 0;
      let retired = false;
      child = fork(selfPath, ['--child', args.scoreRoot], {
        execArgv: [`--max-old-space-size=${args.maxHeapMb}`],
        stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
        serialization: 'advanced',
      });
      activeWorkers.add(child);

      const retire = () => {
        retired = true;
        activeWorkers.delete(child);
        clearTimeout(watchdog);
        watchdog = null;
      };

      const finishRetire = (proc, next) => {
        if (!proc || proc.exitCode !== null || proc.signalCode !== null) return next();
        let done = false;
        const go = () => { if (!done) { done = true; next(); } };
        proc.once('exit', go);
        killChild(proc);
        setTimeout(go, 500).unref();
      };

      const handleFailure = (err) => {
        if (retired) return;
        const msg = errorText(err);
        const proc = child;
        retire();
        const failedItem = current;
        current = null;
        if (failedItem) {
          saveRecord({
            r: failedItem.r,
            id: failedItem.id,
            src: failedItem.src,
            title: failedItem.title,
            err: msg,
          });
        }
        finishRetire(proc, () => {
          if (stopping) resolve();
          else startWorker();
        });
      };

      const assign = async () => {
        if (retired) return;
        if (stopping) {
          const proc = child;
          retire();
          return finishRetire(proc, resolve);
        }
        if (processedInWorker >= args.recycleEvery) {
          const proc = child;
          retire();
          return finishRetire(proc, startWorker);
        }
        let item;
        try {
          item = await takeNext();
        } catch (err) {
          console.error(`[sweep] DB fetch error on slot ${slotIdx}: ${errorText(err)}`);
          if (stopping) {
            const proc = child;
            retire();
            return finishRetire(proc, resolve);
          }
          setTimeout(assign, 2000);
          return;
        }
        if (retired) return;
        if (!item) {
          const proc = child;
          retire();
          return finishRetire(proc, resolve);
        }
        current = item;
        const mxlBytes = item.mxl;
        current.mxl = undefined;
        watchdog = setTimeout(() => {
          handleFailure(new Error(`Audit exceeded ${Math.round(args.timeoutMs / 1000)} seconds on this score`));
        }, args.timeoutMs);
        try {
          child.send({
            r: item.r,
            id: item.id,
            src: item.src,
            title: item.title,
            mxl: mxlBytes,
            abc: item.abc,
          });
        } catch (err) {
          handleFailure(err);
        }
      };

      child.on('message', (message) => {
        if (retired) return;
        if (message?.kind === 'ready') {
          assign();
          return;
        }
        clearTimeout(watchdog);
        watchdog = null;
        const item = current;
        current = null;
        processedInWorker++;
        if (item) {
          saveRecord({ r: item.r, id: item.id, src: item.src, title: item.title, ...message.result });
        }
        assign();
      });

      child.on('error', handleFailure);
      child.on('exit', (code, signal) => {
        if (!retired) {
          const reason = signal === 'SIGABRT'
            ? 'Worker aborted (SIGABRT, likely JS heap out of memory)'
            : signal
              ? `Worker killed by signal ${signal}`
              : `Worker exited with code ${code}`;
          handleFailure(new Error(reason));
        }
      });
    };

    startWorker();
  });

  if (stats.completed < stats.total) {
    await Promise.all(Array.from({ length: args.workers }, (_, i) => runSlot(i)));
  }

  flushBuffers();
  await pool.end().catch(() => {});

  const finalStatus = stopping ? 'interrupted' : 'completed';
  const finalSnap = buildSnapshot(finalStatus);
  atomicWriteJson(progressPath, finalSnap);
  if (finalStatus === 'completed') atomicWriteJson(summaryPath, finalSnap);
  try { unlinkSync(pidPath); } catch {}
  console.log(`[sweep] ${finalStatus}: ${JSON.stringify(finalSnap, null, 2)}`);
  if (stopping) process.exitCode = 130;
} else {
  const scoreRoot = process.argv[3];
  const lib = async (name) => import(pathToFileURL(join(scoreRoot, 'packages', 'score', 'dist', `${name}.mjs`)));
  const [
    { DEFAULT_SCORE_ENGRAVING_OPTIONS, renderEngravedScore, validateScoreAlignment },
    { extractMusicXml, parseMusicXmlForImport },
  ] = await Promise.all(['engraving', 'musicxml'].map(lib));

  // Suppress noisy abcjs debug logs inside worker threads.
  console.log = () => {};
  console.warn = () => {};
  console.error = () => {};

  let dom = parseHTML('<!doctype html><html><body></body></html>');
  dom.window.DOMParser = LinkedomParser;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  let processed = 0;

  const resetDom = () => {
    if (processed++ % 100 === 0 && processed > 1) {
      dom = parseHTML('<!doctype html><html><body></body></html>');
      dom.window.DOMParser = LinkedomParser;
      globalThis.window = dom.window;
      globalThis.document = dom.window.document;
    }
  };

  const checkAbc = (abc, sourceMeasures) => {
    const target = dom.document.body.appendChild(dom.document.createElement('div'));
    try {
      const tunes = renderEngravedScore(
        target,
        abc,
        { add_classes: true, ...DEFAULT_SCORE_ENGRAVING_OPTIONS },
        { preserveInlineTempo: true },
      );
      if (!tunes.length) throw new Error('No ABC tune to engrave');
      const result = validateScoreAlignment(tunes[0], { sourceMeasures });
      const ic = summarizeIssues(result.issues);
      const ex = result.issues
        .filter((i) => i.severity === 'error' || i.code !== 'PARSER_ERROR_WARNING')
        .slice(0, 4)
        .map((i) => ({
          c: i.code,
          sv: i.severity === 'error' ? 'e' : 'w',
          ...(i.measure != null ? { m: i.measure } : {}),
          ...(i.voice != null ? { v: i.voice } : {}),
          ...(i.staff != null ? { st: i.staff } : {}),
          ...(i.system != null ? { sy: i.system } : {}),
          ...(i.expected != null ? { exp: i.expected } : {}),
          ...(i.actual != null ? { act: i.actual } : {}),
        }));
      return {
        ok: result.ok,
        m: sourceMeasures,
        pm: result.summary.parsedMeasures,
        v: result.summary.voiceCount,
        s: result.summary.systems,
        ...(result.summary.expandedBars != null ? { eb: result.summary.expandedBars } : {}),
        bw: result.summary.benignParserWarnings,
        ew: result.summary.errorParserWarnings,
        ...(Object.keys(ic).length ? { ic } : {}),
        ...(ex.length ? { ex } : {}),
      };
    } catch (error) {
      return { err: errorText(error) };
    } finally {
      target.remove();
    }
  };

  const auditItem = async ({ mxl, abc: cachedAbc }) => {
    const t0 = performance.now();
    resetDom();
    let sourceMeasures;
    let freshAbc;
    let fresh;
    try {
      const ab = mxl.buffer.slice(mxl.byteOffset, mxl.byteOffset + mxl.byteLength);
      const xml = await extractMusicXml(ab);
      sourceMeasures = fastCountSourceMeasures(xml);
      freshAbc = parseMusicXmlForImport(xml, { cache: false }).abc;
      fresh = checkAbc(freshAbc, sourceMeasures);
    } catch (error) {
      fresh = { err: errorText(error) };
    }
    let cached;
    if (cachedAbc) {
      const body = (s) => s?.replace(/\r\n?/g, '\n').replace(/^[TCQ]:[^\n]*(?:\n|$)/gm, '').trim();
      const same = body(cachedAbc) === body(freshAbc);
      if (same && !fresh.err) {
        cached = { same: true, ok: fresh.ok, ...(fresh.ic ? { ic: fresh.ic } : {}) };
      } else {
        const c = checkAbc(cachedAbc, sourceMeasures);
        cached = { same: false, ok: c.ok, ...(c.err ? { err: c.err } : {}), ...(c.ic ? { ic: c.ic } : {}) };
      }
    }
    const ms = Math.round(performance.now() - t0);
    return { ...fresh, ...(cached ? { cached } : {}), ms };
  };

  process.on('message', async (item) => {
    let result;
    try {
      result = await auditItem(item);
    } catch (error) {
      result = { err: errorText(error) };
    }
    process.send({ kind: 'result', result });
  });
  process.send({ kind: 'ready' });
}
