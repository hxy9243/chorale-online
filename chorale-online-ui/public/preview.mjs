import { catalogResponse, isCatalogRequest } from './catalog.mjs';

let indexed;
let staticCatalog;
const fold = (value) => (value || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const tokens = (value) => fold(value).match(/[\p{L}\p{N}]+/gu) ?? [];

function archiveRecord(row) {
  const [id, title, composer, instruments, year, musical_key, license_conflict] = row;
  return { id, title, composer, instruments, year, musical_key, license_conflict };
}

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
    if (matches >= offset && results.length < 25) results.push(archiveRecord(data.records[index]));
    matches++;
  }
  return { info: data.info, page, results, matches };
}

function previewShuffle(data, params) {
  const limit = Math.min(50, Math.max(1, Number.parseInt(params.get('limit'), 10) || 8));
  const pool = data.records.slice();
  const count = Math.min(limit, pool.length);
  for (let i = 0; i < count; i++) {
    const index = i + Math.floor(Math.random() * (pool.length - i));
    [pool[i], pool[index]] = [pool[index], pool[i]];
  }
  return { source: 'archive', info: data.info, results: pool.slice(0, count).map(archiveRecord) };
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
  if (url.pathname === '/api/archive/shuffle' || url.pathname === '/api/discovery') {
    if (data.archive?.info) return Response.json(previewShuffle(data.archive, url.searchParams));
    return Response.json(catalogResponse(data.catalog, url));
  }
  if (url.pathname === '/api/search') {
    if (data.archive?.info) return Response.json({ source: 'archive', ...previewArchive(data.archive, url.searchParams) });
    return Response.json(catalogResponse(data.catalog, url));
  }
  if (url.pathname === '/catalog.json') return Response.json(data.catalog);
  if (url.pathname === '/api/archive') return Response.json(previewArchive(data.archive, url.searchParams));
  if (url.pathname.startsWith('/api/archive/')) {
    const id = decodeURIComponent(url.pathname.slice('/api/archive/'.length));
    const row = data.archive?.records.find((entry) => entry[0] === id);
    return row ? Response.json({ info: data.archive.info, result: archiveRecord(row) })
      : new Response('Not found', { status: 404 });
  }
  const name = url.pathname.match(/^\/scores\/([a-z\d-]+)\.abc$/)?.[1];
  if (name && data.scores[name]) return new Response(data.scores[name]);
  return new Response('Missing preview asset', { status: 404 });
}
