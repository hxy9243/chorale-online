function fold(text) {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

export function searchCatalog(catalog, query) {
  const terms = fold(query).split(' ').filter(Boolean);
  if (!terms.length) return query.trim() ? [] : catalog;
  return catalog.filter((item) => {
    const key = fold([item.title, item.composer, item.work, item.collection, item.instrument, item.period].join(' '));
    return terms.every((term) => key.includes(term));
  });
}

const discoverySize = 8;
const pageSize = 25;
export const maxPage = 12_000;

export function clampLimit(limit, fallback = discoverySize) {
  const parsed = Number.parseInt(limit, 10);
  return Number.isNaN(parsed) ? fallback : Math.min(50, Math.max(1, parsed));
}

export function clampPage(page) {
  const parsed = Number.parseInt(page, 10);
  return Number.isNaN(parsed) ? 1 : Math.min(maxPage, Math.max(1, parsed));
}

export function shuffleCatalog(catalog, limit = discoverySize) {
  const entries = catalog.slice();
  const count = Math.min(clampLimit(limit), entries.length);
  for (let i = 0; i < count; i++) {
    const index = i + Math.floor(Math.random() * (entries.length - i));
    [entries[i], entries[index]] = [entries[index], entries[i]];
  }
  return entries.slice(0, count);
}

export function isCatalogRequest(url) {
  return url.pathname === '/api/search' || url.pathname === '/api/discovery' || url.pathname === '/api/archive/shuffle';
}

export function catalogResponse(catalog, url) {
  const query = (url.searchParams.get('q') ?? '').trim();
  const limit = clampLimit(url.searchParams.get('limit'));
  const page = clampPage(url.searchParams.get('page'));
  const isShuffle = url.pathname === '/api/discovery' || url.pathname === '/api/archive/shuffle';
  const mapEntry = ({ id, title, composer, work, source, source_url, license, license_url, attribution }) => ({
    id, title, composer, work, source, source_url: source_url ?? source, license, license_url, attribution,
  });
  if (isShuffle) {
    return { source: 'curated', info: null, results: shuffleCatalog(catalog, limit).map(mapEntry) };
  }
  const all = query ? searchCatalog(catalog, query) : [];
  const offset = (page - 1) * pageSize;
  const results = all.slice(offset, offset + pageSize).map(mapEntry);
  return { source: 'curated', info: null, page, matches: all.length, results };
}
