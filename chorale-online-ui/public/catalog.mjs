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

function discoverySample(catalog) {
  const entries = catalog.slice();
  const count = Math.min(discoverySize, entries.length);
  for (let i = 0; i < count; i++) {
    const index = i + Math.floor(Math.random() * (entries.length - i));
    [entries[i], entries[index]] = [entries[index], entries[i]];
  }
  return entries.slice(0, count);
}

export function isCatalogRequest(url) {
  return url.pathname === '/api/search' || url.pathname === '/api/discovery';
}

export function catalogResponse(catalog, url) {
  const query = (url.searchParams.get('q') ?? '').trim();
  const entries = url.pathname === '/api/discovery' ? discoverySample(catalog)
    : query ? searchCatalog(catalog, query) : [];
  return { results: entries.map(({ id, title, composer, work }) => ({ id, title, composer, work })) };
}
