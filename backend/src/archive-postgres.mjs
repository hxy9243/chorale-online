import { clampLimit } from 'chorale-online-ui/catalog';
import { archiveForms, browsePageSize, browseParams, facetKeys, formWords, instrumentAliases, optionLimit } from 'chorale-online-ui/discovery-search';
import { musicalTerms } from './music-search.mjs';

export { clampLimit };

const pageSize = 25;
const scoreColumns = `
  score.id, score.title, score.movement_title, score.composer, score.arranger,
  score.instruments, score.year, score.musical_key, score.opus, score.work_number,
  score.era, score.time_signatures, score.license_conflict
`;
const relevanceSql = (row) => `sum(
  ln(1.0 + (info.count - stats.document_count + 0.5) / (stats.document_count + 0.5))
  * cardinality(token.positions) * 2.2
  / (cardinality(token.positions) + 1.2 * (0.25 + 0.75 * ${row}.document_length / info.average_length))
)`;
const searchSql = `
  WITH matching AS MATERIALIZED (
    SELECT id, document, document_length
    FROM archive_score WHERE document @@ to_tsquery('simple', $1)
  ), ranked AS (
    SELECT matching.id, ${relevanceSql('matching')} AS relevance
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
  WHERE score.row_num = ANY ($1::integer[])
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
  SELECT ${scoreColumns}, to_jsonb(score)->'attribution' AS attribution
  FROM archive_score score
  WHERE score.id = $1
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

function searchTerms(text, exact) {
  const prefixes = text.filter((word) => word.length > 1 && !/^\p{N}+$/u.test(word));
  const literals = [...exact, ...text.filter((word) => !prefixes.includes(word))];
  const expression = [...literals, ...prefixes.map((word) => word + ':*')].join(' & ');
  const patterns = [...literals, ...prefixes.map((word) => word + '%')];
  return { expression, patterns };
}

async function rankedSearch(client, text, exact, page) {
  const { expression, patterns } = searchTerms(text, exact);
  const { rows: [result] } = await client.query(searchSql, [expression, patterns, pageSize, (page - 1) * pageSize]);
  return result;
}

const everyFacet = facetKeys.map((key) => `${key}_ok`).join(' AND ');
const matchingFacets = facetKeys.map((key) => `
  NOT ($4::jsonb ? '${key}') OR EXISTS (
    SELECT 1 FROM unnest(${key}) AS option(label) WHERE ($4::jsonb -> '${key}') ? lower(label)
  ) AS ${key}_ok
`).join(',');
const facetCounts = facetKeys.map((key) => `'${key}', (
  SELECT coalesce(json_agg(item ORDER BY item.count DESC, item.label), '[]'::json)
  FROM (
    SELECT min(label) AS label, count(DISTINCT marked.id)::integer AS count
    FROM marked CROSS JOIN LATERAL unnest(${key}) AS option(label)
    WHERE label <> '' AND ${facetKeys.filter((other) => other !== key).map((other) => `${other}_ok`).join(' AND ')}
    GROUP BY lower(label) ORDER BY count DESC, min(label) LIMIT ${optionLimit}
  ) item
)`).join(',');
const formTerms = [...new Set(Object.keys(formWords).map((word) => word.normalize('NFD').replace(/\p{M}/gu, '')))].join(' | ');

async function browsePage(client, { text, exact, page, selected, hasFiles }) {
  const { expression, patterns } = searchTerms(text, exact);
  const filters = Object.fromEntries(Object.entries(selected).filter(([, values]) => values.length)
    .map(([key, values]) => [key, values.map((value) => value.toLowerCase())]));
  const { rows: [result] } = await client.query(`
    WITH candidates AS MATERIALIZED (
      SELECT score.id, ARRAY[score.composer] AS composer,
        CASE WHEN score.era = '' THEN ARRAY[]::text[] ELSE regexp_split_to_array(score.era, '\\s*[/;]\\s*') END AS era,
        ARRAY[coalesce($6::jsonb ->> score.id, CASE WHEN score.document @@ to_tsquery('simple', $9)
          THEN $7::jsonb ->> (regexp_match(lower(score.title || ' ' || score.movement_title), $8))[1]
        END, '')] AS form,
        CASE WHEN parts.names = ARRAY['Piano'] AND score.instruments !~ '[;,]'
          THEN array_append(parts.names, 'Solo piano') ELSE parts.names END AS instrument
      FROM archive_score score
      CROSS JOIN LATERAL (
        SELECT CASE WHEN score.instruments = '' THEN ARRAY[]::text[] ELSE ARRAY(
          SELECT DISTINCT coalesce($5::jsonb ->> lower(trim(part)),
            CASE lower(trim(part)) WHEN 'piano' THEN 'Piano' ELSE trim(part) END)
          FROM regexp_split_to_table(score.instruments, '[;,]') AS part WHERE trim(part) <> ''
        ) END AS names
      ) parts
      WHERE ${expression ? "score.document @@ to_tsquery('simple', $1::text)" : "$1::text = ''"}
    ), marked AS MATERIALIZED (
      SELECT *, ${matchingFacets} FROM candidates
    ), matching AS MATERIALIZED (
      SELECT id FROM marked WHERE ${everyFacet}
    ), ranked AS (
      ${expression ? `
        SELECT matching.id, ${relevanceSql('indexed')} AS relevance
        FROM matching JOIN archive_score indexed USING (id)
        CROSS JOIN LATERAL unnest(indexed.document) AS token
        JOIN archive_term stats ON stats.term = token.lexeme
        CROSS JOIN archive_info info
        WHERE token.lexeme LIKE ANY ($2::text[])
        GROUP BY matching.id
      ` : 'SELECT id, 0 AS relevance FROM matching WHERE cardinality($2::text[]) = 0'}
      ORDER BY relevance DESC, id LIMIT ${browsePageSize} OFFSET $3
    )
    SELECT (SELECT count(*)::integer FROM matching) AS matches,
      (SELECT json_build_object(${facetCounts})) AS facets,
      coalesce(json_agg(result ORDER BY ranked.relevance DESC, ranked.id), '[]'::json) AS results
    FROM ranked JOIN archive_score score USING (id) JOIN marked USING (id)
    CROSS JOIN LATERAL (
      SELECT ${scoreColumns}, nullif(marked.form[1], '') AS form,
        ${hasFiles ? 'EXISTS (SELECT 1 FROM archive_score_file file WHERE file.id = score.id)' : 'false'} AS available
    ) result
  `, [expression, patterns, (page - 1) * browsePageSize, JSON.stringify(filters), JSON.stringify(instrumentAliases),
    JSON.stringify(archiveForms), JSON.stringify(formWords), '\\m(' + Object.keys(formWords).join('|') + ')\\M', formTerms]);
  return result;
}

async function hasScoreFiles(client) {
  const { rows: [row] } = await client.query("SELECT to_regclass('archive_score_file') IS NOT NULL AS present");
  return row.present;
}

export function postgresArchive(pool) {
  let initialBrowse;
  return {
    async browse(params) {
      const { query, page, selected } = browseParams(params);
      const initial = !query && page === 1 && facetKeys.every((key) => !selected[key].length);
      if (initial && initialBrowse?.expires > Date.now()) return initialBrowse.request;
      const request = withReadTransaction(pool, { info: null }, async (client, info) => {
        if (!info) return {};
        const { text, exact, relaxed } = archiveQuery(query);
        const hasFiles = await hasScoreFiles(client);
        let result = await browsePage(client, { text, exact, page, selected, hasFiles });
        if (!result.matches && relaxed) {
          result = await browsePage(client, { text, exact: relaxed, page, selected, hasFiles });
          if (result.matches) result.keyFallback = true;
        }
        return result;
      });
      if (initial) {
        initialBrowse = { request, expires: Date.now() + 60_000 };
        request.then((value) => { if (!value.info && initialBrowse?.request === request) initialBrowse = null; },
          () => { if (initialBrowse?.request === request) initialBrowse = null; });
      }
      return request;
    },
    async availability(ids) {
      return withReadTransaction(pool, { info: null, results: [] }, async (client, info) => {
        if (info?.source !== 'openmusic') return { results: [] };
        const hasFiles = await hasScoreFiles(client);
        const { rows } = await client.query(`SELECT score.id,
          ${hasFiles ? 'EXISTS (SELECT 1 FROM archive_score_file file WHERE file.id = score.id)' : 'false'} AS available
          FROM archive_score score WHERE score.id = ANY ($1::text[])`, [ids]);
        return { results: rows };
      });
    },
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
          if (results.length && await hasScoreFiles(client)) {
            const { rows: files } = await client.query('SELECT id FROM archive_score_file WHERE id = ANY ($1::text[])', [results.map(({ id }) => id)]);
            const available = new Set(files.map(({ id }) => id));
            results = results.map((record) => ({ ...record, available: available.has(record.id) }));
          } else results = results.map((record) => ({ ...record, available: false }));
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
          'SELECT mxl, abc FROM archive_score_file WHERE id = $1',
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
