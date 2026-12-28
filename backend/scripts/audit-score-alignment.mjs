import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isMainThread, parentPort, Worker } from 'node:worker_threads';
import pg from 'pg';

const scoreRoot = process.env.CHORALE_SCORE_ROOT
  ?? '/home/kevin/Workspace/chorale/.agents/worktrees/volta-validation';
const outDir = process.env.CHORALE_AUDIT_OUT
  ?? '/home/kevin/Workspace/chorale-online/.state/alignment-audit-2026-12-28';
const archiveFilter = "s.license_conflict IS DISTINCT FROM 'true'";
const database = () => new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  options: '-c default_transaction_read_only=on',
  connectionTimeoutMillis: 8000,
  statement_timeout: 30000,
});
const errorText = (err) => String(err?.message ?? err).split('\n')[0].slice(0, 200);

function summarizeIssues(issues = []) {
  const counts = {};
  for (const issue of issues) {
    counts[issue.code] = (counts[issue.code] ?? 0) + 1;
  }
  return counts;
}

if (isMainThread) {
  assert.ok(process.env.DATABASE_URL, 'DATABASE_URL is required');
  mkdirSync(outDir, { recursive: true });
  const pool = database();
  const rows = await pool.query(`
    SELECT s.id, left(s.title, 200) AS title, left(s.composer, 120) AS composer,
           f.id IS NOT NULL AS playable, f.abc IS NOT NULL AS has_cached_abc
    FROM archive_score s LEFT JOIN archive_score_file f USING (id)
    WHERE ${archiveFilter}
    ORDER BY s.id
  `).then(({ rows }) => rows).finally(() => pool.end());
  assert.ok(rows.length, 'No archive scores found');

  const output = join(outDir, 'records.jsonl');
  writeFileSync(output, '');
  const started = Date.now();
  const totals = {
    total: rows.length,
    completed: 0,
    noFile: 0,
    errors: 0,
    barlinesNormalized: 0,
    freshFailed: 0,
    cachedCompared: 0,
    cachedFailed: 0,
    cachedOnlyFailed: 0,
    freshIssueScores: {},
    cachedIssueScores: {},
    freshIssueTotals: {},
    cachedIssueTotals: {},
    freshParserErrorScores: 0,
  };

  const recordIssues = (view, scoreCounts, totalCounts) => {
    if (!view?.issueCounts) return;
    for (const [code, count] of Object.entries(view.issueCounts)) {
      scoreCounts[code] = (scoreCounts[code] ?? 0) + 1;
      totalCounts[code] = (totalCounts[code] ?? 0) + count;
    }
  };

  const save = (result) => {
    appendFileSync(output, JSON.stringify(result) + '\n');
    totals.completed++;
    if (result.noFile) totals.noFile++;
    if (result.error || result.fresh?.error || result.cached?.error) totals.errors++;
    if (result.barlinesNormalized) totals.barlinesNormalized++;
    if (result.fresh?.ok === false) totals.freshFailed++;
    if (result.fresh?.summary?.errorParserWarnings > 0) totals.freshParserErrorScores++;
    if (result.cached) {
      totals.cachedCompared++;
      if (result.cached.ok === false) totals.cachedFailed++;
      if (result.cached.ok === false && result.fresh?.ok === true) totals.cachedOnlyFailed++;
    }
    recordIssues(result.fresh, totals.freshIssueScores, totals.freshIssueTotals);
    recordIssues(result.cached, totals.cachedIssueScores, totals.cachedIssueTotals);
    if (totals.completed === rows.length || totals.completed % 100 === 0) progress();
  };

  function progress() {
    const snap = { ...totals, seconds: Math.round((Date.now() - started) / 1000) };
    writeFileSync(join(outDir, 'progress.json'), JSON.stringify(snap, null, 2) + '\n');
    console.log(
      `Audited ${totals.completed}/${totals.total} (${snap.seconds}s): ` +
      `freshFailed=${totals.freshFailed}, cachedFailed=${totals.cachedFailed}, ` +
      `barlinesNormalized=${totals.barlinesNormalized}, errors=${totals.errors}`,
    );
  }

  let next = 0;
  const concurrent = Number(process.env.CHORALE_AUDIT_WORKERS ?? 8);
  assert.ok(Number.isInteger(concurrent) && concurrent >= 1 && concurrent <= 12);
  progress();

  const runSlot = () => new Promise((resolve) => {
    let current;
    let watchdog;
    let worker;
    const start = () => {
      worker = new Worker(new URL(import.meta.url), {
        resourceLimits: { maxOldGenerationSizeMb: 1024 },
      });
      let retired = false;
      worker.on('message', (message) => {
        if (retired) return;
        if (message.kind === 'ready') return assign();
        clearTimeout(watchdog);
        save({ ...current, ...message.result });
        current = undefined;
        assign();
      });
      const failed = (err) => {
        if (retired) return;
        retired = true;
        clearTimeout(watchdog);
        if (current) {
          save({ ...current, error: errorText(err) });
          current = undefined;
          worker.terminate().finally(start);
        } else {
          console.error(errorText(err));
          process.exitCode = 1;
          worker.terminate().finally(resolve);
        }
      };
      worker.on('error', failed);
      worker.on('exit', (code) => {
        if (!retired && code) failed(new Error(`Worker exited with code ${code}`));
      });
      function assign() {
        while (next < rows.length && !rows[next].playable) save({ ...rows[next++], noFile: true });
        if (next === rows.length) {
          retired = true;
          worker.terminate().finally(resolve);
          return;
        }
        current = rows[next++];
        watchdog = setTimeout(() => failed(new Error('Audit exceeded 120 seconds on this score')), 120000);
        worker.postMessage(current);
      }
    };
    start();
  });

  await Promise.all(Array.from({ length: concurrent }, runSlot));
  await pool?.end?.().catch(() => {});
  assert.equal(totals.completed, rows.length, 'Audit incomplete');
  const summary = { ...totals, seconds: Math.round((Date.now() - started) / 1000) };
  writeFileSync(join(outDir, 'summary.json'), JSON.stringify(summary, null, 2) + '\n');
  console.log('SUMMARY:', JSON.stringify(summary, null, 2));
} else {
  const require = createRequire(join(scoreRoot, 'package.json'));
  const { JSDOM } = require('jsdom');
  const lib = async (name) => import(pathToFileURL(join(scoreRoot, 'packages', 'score', 'dist', `${name}.mjs`)));
  const [
    { DEFAULT_SCORE_ENGRAVING_OPTIONS, renderEngravedScore, validateScoreAlignment },
    { extractMusicXml, normalizeMusicXmlBarlines, parseMusicXmlForImport },
  ] = await Promise.all(['engraving', 'musicxml'].map(lib));

  const pool = database();
  let dom = new JSDOM('');
  let processed = 0;
  const resetDocument = () => {
    if (processed++ % 25 === 0 && processed > 1) {
      dom.window.close();
      dom = new JSDOM('');
    }
    globalThis.window = dom.window;
    globalThis.document = dom.window.document;
  };

  const check = (abc, sourceMeasures) => {
    const target = document.body.appendChild(document.createElement('div'));
    try {
      const tunes = renderEngravedScore(
        target,
        abc,
        { add_classes: true, ...DEFAULT_SCORE_ENGRAVING_OPTIONS },
        { preserveInlineTempo: true },
      );
      if (!tunes.length) throw new Error('No ABC tune to engrave');
      const result = validateScoreAlignment(tunes[0], { sourceMeasures });
      const issueCounts = summarizeIssues(result.issues);
      const examples = result.issues
        .filter((i) => i.severity === 'error' || (i.code !== 'PARSER_ERROR_WARNING'))
        .slice(0, 6);
      return {
        ok: result.ok,
        summary: result.summary,
        issueCounts,
        examples,
      };
    } catch (error) {
      return { error: errorText(error) };
    } finally {
      target.remove();
    }
  };

  const audit = async ({ id }) => {
    resetDocument();
    const { rows: [file] } = await pool.query('SELECT abc, mxl FROM archive_score_file WHERE id = $1', [id]);
    if (!file) return { noFile: true };
    let sourceMeasures;
    let barlinesNormalized = false;
    let fresh;
    let freshAbc;
    let cached;
    try {
      if (!file.mxl) throw new Error('No MusicXML file');
      const xml = await extractMusicXml(file.mxl.buffer.slice(file.mxl.byteOffset, file.mxl.byteOffset + file.mxl.byteLength));
      const root = new window.DOMParser().parseFromString(xml, 'text/xml').documentElement;
      if (root.localName === 'score-partwise') {
        sourceMeasures = Math.max(
          0,
          ...[...root.children]
            .filter((part) => part.localName === 'part')
            .map((part) => [...part.children].filter((m) => m.localName === 'measure').length),
        );
      } else if (root.localName === 'score-timewise') {
        sourceMeasures = [...root.children].filter((m) => m.localName === 'measure').length;
      }
      const normXml = normalizeMusicXmlBarlines(xml);
      barlinesNormalized = normXml !== xml;
      freshAbc = parseMusicXmlForImport(xml, { cache: false }).abc;
      fresh = check(freshAbc, sourceMeasures);
    } catch (error) {
      fresh = { error: errorText(error) };
    }
    if (file.abc) {
      const body = (abc) => abc?.replace(/\r\n?/g, '\n').replace(/^[TCQ]:[^\n]*(?:\n|$)/gm, '').trim();
      const sameAsFresh = body(file.abc) === body(freshAbc);
      cached = { sameAsFresh, ...(sameAsFresh ? fresh : check(file.abc, sourceMeasures)) };
    }
    return { sourceMeasures, barlinesNormalized, fresh, cached };
  };

  parentPort.on('message', async (record) => {
    let result;
    try { result = await audit(record); }
    catch (error) { result = { error: errorText(error) }; }
    parentPort.postMessage({ kind: 'result', result });
  });
  parentPort.postMessage({ kind: 'ready' });
}
