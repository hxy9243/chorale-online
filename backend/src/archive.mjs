import { DatabaseSync } from 'node:sqlite';
import { existsSync } from 'node:fs';

export const archiveExpression = (query) =>
  (query.slice(0, 220).match(/[\p{L}\p{N}\p{M}]+/gu) ?? [])
    .slice(0, 12).map((term) => '"' + term + '"*').join(' AND ');

export function openArchive(path) {
  if (!existsSync(path)) return null;
  const db = new DatabaseSync(path, { readOnly: true });
  const info = db.prepare('SELECT source, count FROM details').get();
  const search = db.prepare(`
    SELECT score.* FROM search JOIN score ON score.rowid = search.rowid
    WHERE search MATCH ? ORDER BY rank, search.rowid LIMIT ? OFFSET ?
  `);
  const count = db.prepare('SELECT count(*) AS count FROM search WHERE search MATCH ?');
  return {
    info,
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
  };
}
