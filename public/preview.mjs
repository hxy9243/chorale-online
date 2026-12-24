let indexed;
const fold = (value) => (value || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const tokens = (value) => fold(value).match(/[\p{L}\p{N}]+/gu) ?? [];

function previewArchive(data, params) {
  if (!data) return { info: null };
  const page = Math.max(1, Number.parseInt(params.get('page'), 10) || 1);
  const terms = tokens((params.get('q') || '').slice(0, 220)).slice(0, 12);
  if (!terms.length) return { info: data.info, page, results: [], matches: 0 };

  indexed ??= data.records.map((row) => tokens(row.slice(1, 5).join(' ')));
  const results = [];
  const offset = (page - 1) * 25;
  let matches = 0;
  for (let index = 0; index < indexed.length; index++) {
    if (!terms.every((term) => indexed[index].some((token) => token.startsWith(term)))) continue;
    if (matches >= offset && results.length < 25) {
      const [id, title, composer, instruments, year, musical_key, license_conflict] = data.records[index];
      results.push({ id, title, composer, instruments, year, musical_key, license_conflict });
    }
    matches++;
  }
  return { info: data.info, page, results, matches };
}

export function getResource(path) {
  const data = globalThis.choralePreview;
  if (!data) return fetch(path);
  const url = new URL(path, 'http://localhost');
  if (url.pathname === '/catalog.json') return Promise.resolve(Response.json(data.catalog));
  if (url.pathname === '/api/archive') return Promise.resolve(Response.json(previewArchive(data.archive, url.searchParams)));
  const name = url.pathname.match(/^\/scores\/([a-z\d-]+)\.abc$/)?.[1];
  if (name && data.scores[name]) return Promise.resolve(new Response(data.scores[name]));
  return Promise.resolve(new Response('Missing preview asset', { status: 404 }));
}
