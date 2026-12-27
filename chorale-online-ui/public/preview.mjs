import { catalogResponse, clampLimit, clampPage, isCatalogRequest } from './catalog.mjs';
import { browseRecords, discoveryResponse } from './discovery-search.mjs';

const indexCache = new WeakMap();
let staticCatalog;
const fold = (value) => (value || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const tokens = (value) => fold(value).match(/[\p{L}\p{N}]+/gu) ?? [];

function archiveRecord(row) {
  const [id, title, composer, instruments, year, musical_key, license_conflict, era] = row;
  return { id, title, composer, instruments, year, musical_key, license_conflict, ...(era && { era }) };
}

function previewArchive(data, params) {
  if (!data?.info || !Array.isArray(data.records)) return { info: null };
  const page = clampPage(params.get('page'));
  const terms = tokens((params.get('q') || '').slice(0, 220)).slice(0, 12);
  if (!terms.length) return { info: data.info, page, results: [], matches: 0 };

  let indexed = indexCache.get(data.records);
  if (!indexed) {
    indexed = data.records.map((row) => tokens(row.slice(1, 5).join(' ')));
    indexCache.set(data.records, indexed);
  }
  const results = [];
  const offset = (page - 1) * 25;
  let matches = 0;
  for (let index = 0; index < indexed.length; index++) {
    if (data.records[index][6] === 'true') continue;
    if (!terms.every((term) => indexed[index].some((token) => token.startsWith(term)))) continue;
    if (matches >= offset && results.length < 25) results.push(archiveRecord(data.records[index]));
    matches++;
  }
  return { info: data.info, page, results, matches };
}

function previewShuffle(data, params) {
  const limit = clampLimit(params.get('limit'));
  const pool = data.records.filter((row) => row[6] !== 'true');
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
    return Response.json(url.pathname === '/api/search' && url.searchParams.get('browse') === '1'
      ? discoveryResponse(staticCatalog, url.searchParams) : catalogResponse(staticCatalog, url));
  }
  let route;
  try {
    route = decodeURIComponent(url.pathname);
  } catch {
    return new Response('Bad request', { status: 400 });
  }
  const hasArchive = Boolean(data.archive?.info && Array.isArray(data.archive.records));
  if (route === '/api/archive/shuffle' || route === '/api/discovery') {
    if (hasArchive) return Response.json(previewShuffle(data.archive, url.searchParams));
    return Response.json(catalogResponse(data.catalog, url));
  }
  if (route === '/api/search') {
    if (url.searchParams.get('browse') === '1') {
      const records = function* () { for (const row of data.archive.records) yield archiveRecord(row); };
      const archive = hasArchive ? { info: data.archive.info, ...browseRecords(records(), url.searchParams) } : null;
      return Response.json(discoveryResponse(data.catalog, url.searchParams, archive));
    }
    if (hasArchive) return Response.json({ source: 'archive', ...previewArchive(data.archive, url.searchParams) });
    return Response.json(catalogResponse(data.catalog, url));
  }
  if (route === '/catalog.json') return Response.json(data.catalog);
  if (route === '/api/archive') return Response.json(previewArchive(data.archive, url.searchParams));
  if (route.startsWith('/api/archive/')) {
    const rest = route.slice('/api/archive/'.length);
    if (rest.endsWith('/abc')) return new Response('Not found', { status: 404 });
    const id = rest;
    if (!id || id.includes('/') || id.length > 220 || !hasArchive) return new Response('Not found', { status: 404 });
    const row = data.archive.records.find((entry) => entry[0] === id && entry[6] !== 'true');
    return row ? Response.json({ info: data.archive.info, result: archiveRecord(row) })
      : new Response('Not found', { status: 404 });
  }
  const name = route.match(/^\/scores\/([a-z\d-]+)\.abc$/)?.[1];
  if (name && data.scores[name]) return new Response(data.scores[name]);
  return new Response('Missing preview asset', { status: 404 });
}
