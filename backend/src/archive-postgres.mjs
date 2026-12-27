import { clampLimit } from 'chorale-online-ui/catalog';
import { musicalTerms } from './music-search.mjs';

export { clampLimit };

const pageSize = 25;
const scoreColumns = `
  score.id, score.title, score.movement_title, score.composer, score.arranger,
  score.instruments, score.year, score.musical_key, score.opus, score.work_number,
  score.era, score.time_signatures, score.license_conflict,
  score.source, score.license, score.source_url, score.source_ref,
  score.source_path, score.license_url, score.attribution, score.imported_at
`;
const searchSql = `
  WITH matching AS MATERIALIZED (
    SELECT id, document, document_length
    FROM archive_score
    WHERE document @@ to_tsquery('simple', $1) AND license_conflict <> 'true'
  ), ranked AS (
    SELECT matching.id, sum(
      ln(1.0 + (info.count - stats.document_count + 0.5) / (stats.document_count + 0.5))
      * cardinality(token.positions) * 2.2
      / (cardinality(token.positions) + 1.2 * (0.25 + 0.75 * matching.document_length / info.average_length))
    ) AS relevance
    FROM matching
    CROSS JOIN LATERAL unnest(matching.document) AS token
    JOIN archive_term stats ON stats.term = token.lexeme
    CROSS JOIN archive_info info
    WHERE token.lexeme LIKE ANY ($2::text[])
    GROUP BY matching.id
    ORDER BY relevance DESC, matching.id
    LIMIT $3 OFFSET $4
  )
  SELECT (SELECT count(*)::integer FROM matching) AS matches,
    COALESCE(json_agg(result ORDER BY ranked.relevance DESC, ranked.id), '[]'::json) AS results
  FROM ranked JOIN archive_score score USING (id)
  CROSS JOIN LATERAL (
    SELECT ${scoreColumns}
  ) result
`;
const hasRowNumSql = `
  SELECT EXISTS (
    SELECT 1 FROM pg_attribute
    WHERE attrelid = 'archive_score'::regclass AND attname = 'row_num' AND NOT attisdropped
  ) AS present
`;
const byRowNumsSql = `
  SELECT ${scoreColumns}
  FROM archive_score score
  WHERE score.row_num = ANY ($1::integer[]) AND score.license_conflict <> 'true'
`;
const sampleSql = `
  SELECT ${scoreColumns}
  FROM archive_score score TABLESAMPLE SYSTEM ($2)
  WHERE score.license_conflict <> 'true'
  ORDER BY random()
  LIMIT $1
`;
const randomSql = `
  SELECT ${scoreColumns}
  FROM archive_score score
  WHERE score.license_conflict <> 'true'
  ORDER BY random()
  LIMIT $1
`;
const byIdSql = `
  SELECT ${scoreColumns}
  FROM archive_score score
  WHERE score.id = $1 AND score.license_conflict <> 'true'
`;

function sampleIndices(total, count) {
  const target = Math.min(total, count);
  if (total <= target) return Array.from({ length: target }, (_, i) => i + 1);
  const picked = new Set();
  while (picked.size < target) {
    picked.add(1 + Math.floor(Math.random() * total));
  }
  return [...picked];
}

function shuffleInPlace(items) {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}

async function withReadTransaction(pool, empty, run) {
  const client = await pool.connect();
  let releaseError;
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const { rows: [info] } = await client.query('SELECT source, count FROM archive_info');
    const payload = await run(client, info ?? null);
    await client.query('COMMIT');
    return { ...payload, info: info ?? null };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => { releaseError = error; });
    if (error.code === '42P01') return empty;
    if (error.code === '57014' || error.code?.startsWith?.('08')) releaseError = error;
    throw error;
  } finally {
    client.release(releaseError);
  }
}

export function archiveQuery(input) {
  const { words, fixed, keys, opus } = musicalTerms(input.slice(0, 220));
  const exact = [...new Set([...fixed, ...keys.map((key) => key.exact)])];
  const text = [...new Set(words)].slice(0, 12);
  const relaxed = opus && text.length && keys.length
    ? [...new Set([...fixed, ...keys.map((key) => key.relaxed)])] : null;
  return { text, exact, relaxed };
}

async function rankedSearch(client, text, exact, page) {
  const prefixes = text.filter((word) => word.length > 1 && !/^\p{N}+$/u.test(word));
  const literals = [...exact, ...text.filter((word) => !prefixes.includes(word))];
  const expression = [...literals, ...prefixes.map((word) => word + ':*')].join(' & ');
  const patterns = [...literals, ...prefixes.map((word) => word + '%')];
  const { rows: [result] } = await client.query(searchSql, [expression, patterns, pageSize, (page - 1) * pageSize]);
  return result;
}

export function postgresArchive(pool) {
  return {
    async find(query, page) {
      const empty = { info: null, results: [], matches: 0 };
      return withReadTransaction(pool, empty, async (client, info) => {
        const { text, exact, relaxed } = archiveQuery(query);
        let result = { results: [], matches: 0 };
        if (info && (text.length || exact.length)) {
          result = await rankedSearch(client, text, exact, page);
          if (!result.matches && relaxed) {
            result = await rankedSearch(client, text, relaxed, page);
            if (result.matches) result.keyFallback = true;
          }
        }
        return result;
      });
    },
    async random(limit = 8) {
      const size = clampLimit(limit);
      const empty = { info: null, results: [] };
      return withReadTransaction(pool, empty, async (client, info) => {
        let results = [];
        if (info) {
          const target = Math.min(size, info.count);
          const { rows: [col] } = await client.query(hasRowNumSql);
          if (col?.present) {
            const picks = sampleIndices(info.count, target);
            ({ rows: results } = await client.query(byRowNumsSql, [picks]));
            shuffleInPlace(results);
          }
          if (results.length < target && info.count > 1_000) {
            const percent = Math.min(100, Math.max(0.1, (target * 2_000) / info.count));
            ({ rows: results } = await client.query(sampleSql, [target, percent]));
          }
          if (results.length < target) {
            ({ rows: results } = await client.query(randomSql, [target]));
          }
        }
        return { results };
      });
    },
    async get(id) {
      if (!id) return { info: null, result: null };
      const empty = { info: null, result: null };
      return withReadTransaction(pool, empty, async (client, info) => {
        if (!info) return { result: null };
        const { rows: [result] } = await client.query(byIdSql, [id]);
        return { result: result ?? null };
      });
    },
    async getFile(id) {
      if (!id) return null;
      try {
        const { rows: [row] } = await pool.query(
          `SELECT file.mxl, file.abc
           FROM archive_score_file file
           JOIN archive_score score ON score.id = file.id
           WHERE file.id = $1 AND score.license_conflict = 'false'`,
          [id],
        );
        return row ?? null;
      } catch (error) {
        if (error.code === '42P01') return null;
        throw error;
      }
    },
    async cacheAbc(id, abc) {
      if (!id || !abc) return;
      try {
        await pool.query(
          'UPDATE archive_score_file SET abc = $2 WHERE id = $1 AND abc IS NULL',
          [id, abc],
        );
      } catch (error) {
        if (error.code !== '42P01') throw error;
      }
    },
  };
}
