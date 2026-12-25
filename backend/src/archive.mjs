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
  const random = db.prepare('SELECT * FROM score ORDER BY random() LIMIT ?');
  const byId = db.prepare('SELECT * FROM score WHERE id = ?');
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
    random(limit = 8) {
      const size = Math.min(50, Math.max(1, Number.parseInt(limit, 10) || 8));
      return { results: random.all(size) };
    },
    get(id) {
      if (!id) return null;
      return byId.get(id) ?? null;
    },
  };
}
