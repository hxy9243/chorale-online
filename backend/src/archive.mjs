import { DatabaseSync } from 'node:sqlite';
import { existsSync } from 'node:fs';
import { clampLimit } from 'chorale-online-ui/catalog';
import { browseRecords } from 'chorale-online-ui/discovery-search';

export const archiveExpression = (query) =>
  (query.slice(0, 220).match(/[\p{L}\p{N}\p{M}]+/gu) ?? [])
    .slice(0, 12).map((term) => '"' + term + '"*').join(' AND ');

export function openArchive(path) {
  if (!existsSync(path)) return null;
  const db = new DatabaseSync(path, { readOnly: true });
  const info = db.prepare('SELECT source, count FROM details').get();
  const bounds = db.prepare("SELECT min(rowid) AS minId, max(rowid) AS maxId FROM score WHERE license_conflict <> 'true'");
  const search = db.prepare(`
    SELECT score.* FROM search JOIN score ON score.rowid = search.rowid
    WHERE search MATCH ? AND score.license_conflict <> 'true' ORDER BY rank, search.rowid LIMIT ? OFFSET ?
  `);
  const count = db.prepare(`
    SELECT count(*) AS count FROM search JOIN score ON score.rowid = search.rowid
    WHERE search MATCH ? AND score.license_conflict <> 'true'
  `);
  const byRowId = db.prepare("SELECT * FROM score WHERE rowid = ? AND license_conflict <> 'true'");
  const random = db.prepare("SELECT * FROM score WHERE license_conflict <> 'true' ORDER BY random() LIMIT ?");
  const byId = db.prepare("SELECT * FROM score WHERE id = ? AND license_conflict <> 'true'");
  const browseAll = db.prepare("SELECT * FROM score WHERE license_conflict <> 'true' ORDER BY rowid");
  const browseMatches = db.prepare(`SELECT score.* FROM search JOIN score ON score.rowid = search.rowid
    WHERE search MATCH ? AND score.license_conflict <> 'true' ORDER BY rank, search.rowid`);
  return {
    info,
    browse(params) {
      const expression = archiveExpression(params.get('q') ?? '');
      return browseRecords(expression ? browseMatches.iterate(expression) : browseAll.iterate(), params, Boolean(expression));
    },
    search(query, page) {
      const expression = archiveExpression(query);
      if (!expression) return { results: [], matches: 0 };
      const size = 25;
      const offset = (page - 1) * size;
      return {
        results: search.all(expression, size, offset),
        matches: count.get(expression).count,
      };
    },
    random(limit = 8) {
      const size = clampLimit(limit);
      const { minId, maxId } = bounds.get();
      if (minId == null || maxId == null) return { results: [] };
      const total = info?.count ?? 0;
      const span = maxId - minId + 1;
      const target = total > 0 ? Math.min(size, total) : size;
      const results = [];
      if (span <= target * 4) {
        return { results: random.all(target) };
      }
      const seen = new Set();
      const maxAttempts = target * 8;
      for (let attempt = 0; attempt < maxAttempts && results.length < target; attempt++) {
        const candidate = minId + Math.floor(Math.random() * span);
        if (seen.has(candidate)) continue;
        seen.add(candidate);
        const row = byRowId.get(candidate);
        if (row) results.push(row);
      }
      if (results.length < target) return { results: random.all(target) };
      return { results };
    },
    get(id) {
      if (!id) return null;
      return byId.get(String(id)) ?? null;
    },
  };
}
