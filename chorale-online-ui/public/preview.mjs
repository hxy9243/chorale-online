import { catalogResponse, isCatalogRequest } from './catalog.mjs';

let indexed;
let staticCatalog;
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

export async function getResource(path) {
  const data = globalThis.choralePreview;
  const url = new URL(path, 'http://localhost');
  if (!data) {
    const response = await fetch(path);
    if (!isCatalogRequest(url) || response.status !== 404) return response;
    // Static hosts can still use the checked-in catalog when there is no API handler.
    if (!staticCatalog) {
      const fixture = await fetch('/catalog.json');
      if (!fixture.ok) return response;
      staticCatalog = await fixture.json();
    }
    return Response.json(catalogResponse(staticCatalog, url));
  }
  if (isCatalogRequest(url)) return Response.json(catalogResponse(data.catalog, url));
  if (url.pathname === '/catalog.json') return Response.json(data.catalog);
  if (url.pathname === '/api/archive') return Response.json(previewArchive(data.archive, url.searchParams));
  const name = url.pathname.match(/^\/scores\/([a-z\d-]+)\.abc$/)?.[1];
  if (name && data.scores[name]) return new Response(data.scores[name]);
  return new Response('Missing preview asset', { status: 404 });
}
