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

export function shuffleCatalog(catalog, limit = discoverySize) {
  const entries = catalog.slice();
  const count = Math.min(Math.max(1, limit), entries.length);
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
  const limit = Math.min(50, Math.max(1, Number.parseInt(url.searchParams.get('limit'), 10) || discoverySize));
  const isShuffle = url.pathname === '/api/discovery' || url.pathname === '/api/archive/shuffle';
  const entries = isShuffle ? shuffleCatalog(catalog, limit) : query ? searchCatalog(catalog, query) : [];
  const results = entries.map(({ id, title, composer, work }) => ({ id, title, composer, work }));
  return isShuffle ? { source: 'curated', info: null, results }
    : { source: 'curated', info: null, page: 1, matches: results.length, results };
}
