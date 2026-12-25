import { musicalTerms } from './music-search.mjs';

const pageSize = 25;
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
    SELECT score.id, score.title, score.movement_title, score.composer, score.arranger,
      score.instruments, score.year, score.musical_key, score.opus, score.work_number,
      score.era, score.time_signatures, score.license_conflict
  ) result
`;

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
  };
}
