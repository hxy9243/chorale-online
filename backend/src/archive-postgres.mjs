import { musicalTerms } from './music-search.mjs';

const pageSize = 25;
const scoreColumns = `
  score.id, score.title, score.movement_title, score.composer, score.arranger,
  score.instruments, score.year, score.musical_key, score.opus, score.work_number,
  score.era, score.time_signatures, score.license_conflict
`;
const searchSql = `
  WITH matching AS MATERIALIZED (
    SELECT id, document, document_length
    FROM archive_score WHERE document @@ to_tsquery('simple', $1)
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
const sampleSql = `
  SELECT ${scoreColumns}
  FROM archive_score score TABLESAMPLE SYSTEM ($2)
  ORDER BY random()
  LIMIT $1
`;
const randomSql = `
  SELECT ${scoreColumns}
  FROM archive_score score
  ORDER BY random()
  LIMIT $1
`;
const byIdSql = `
  SELECT ${scoreColumns}
  FROM archive_score score
  WHERE score.id = $1
`;

export function clampLimit(limit, fallback = 8) {
  return Math.min(50, Math.max(1, Number.parseInt(limit, 10) || fallback));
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
      const client = await pool.connect();
      try {
        await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
        const { rows: [info] } = await client.query('SELECT source, count FROM archive_info');
        const { text, exact, relaxed } = archiveQuery(query);
        let result = empty;
        if (info && (text.length || exact.length)) {
          result = await rankedSearch(client, text, exact, page);
          if (!result.matches && relaxed) {
            result = await rankedSearch(client, text, relaxed, page);
            if (result.matches) result.keyFallback = true;
          }
        }
        await client.query('COMMIT');
        return { ...result, info: info ?? null };
      } catch (error) {
        await client.query('ROLLBACK');
        if (error.code === '42P01') return empty;
        throw error;
      } finally {
        client.release();
      }
    },
    async random(limit = 8) {
      const size = clampLimit(limit);
      const empty = { info: null, results: [] };
      const client = await pool.connect();
      try {
        await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
        const { rows: [info] } = await client.query('SELECT source, count FROM archive_info');
        let results = [];
        if (info) {
          if (info.count > 1_000) {
            const percent = Math.min(100, Math.max(0.1, (size * 2_000) / info.count));
            ({ rows: results } = await client.query(sampleSql, [size, percent]));
          }
          if (results.length < Math.min(size, info.count)) {
            ({ rows: results } = await client.query(randomSql, [size]));
          }
        }
        await client.query('COMMIT');
        return { info: info ?? null, results };
      } catch (error) {
        await client.query('ROLLBACK');
        if (error.code === '42P01') return empty;
        throw error;
      } finally {
        client.release();
      }
    },
    async get(id) {
      if (!id) return { info: null, result: null };
      const empty = { info: null, result: null };
      const client = await pool.connect();
      try {
        await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
        const { rows: [info] } = await client.query('SELECT source, count FROM archive_info');
        const { rows: [result] } = info ? await client.query(byIdSql, [id]) : { rows: [] };
        await client.query('COMMIT');
        return { info: info ?? null, result: result ?? null };
      } catch (error) {
        await client.query('ROLLBACK');
        if (error.code === '42P01') return empty;
        throw error;
      } finally {
        client.release();
      }
    },
  };
}
