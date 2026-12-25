export const pagePaths = {
  landing: '/',
  about: '/about',
  studio: '/studio',
};

export function pageAtPath(pathname) {
  const path = pathname.endsWith('/') && pathname !== '/' ? pathname.slice(0, -1) : pathname;
  return Object.keys(pagePaths).find((page) => pagePaths[page] === path);
}

export function readRoute(url, standalone = false) {
  const path = standalone ? 'landing' : pageAtPath(url.pathname);
  const view = url.searchParams.get('view');
  const score = url.searchParams.get('score');
  const archive = url.searchParams.get('archive');
  if (path === 'about' || (standalone && view === 'about')) return { page: 'about', score: null };
  if (path === 'studio' || view === 'abc') {
    return { page: 'studio', score, draft: url.searchParams.get('draft'), ...(archive ? { archive } : {}) };
  }
  return { page: url.searchParams.has('score') || url.searchParams.has('archive') || view === 'library' ? 'library' : 'landing', score, archive };
}

export function routeUrl(base, page, { score, draft, archive } = {}, standalone = false) {
  const url = new URL(base);
  if (!standalone) url.pathname = pagePaths[page] ?? pagePaths.landing;
  url.search = '';
  url.hash = '';
  if (score) url.searchParams.set('score', score);
  else if (archive) url.searchParams.set('archive', archive);
  if (page === 'studio' && draft) url.searchParams.set('draft', draft);
  if (page === 'studio' && standalone) url.searchParams.set('view', 'abc');
  if (page === 'about' && standalone) url.searchParams.set('view', 'about');
  if (page === 'library' && !score && !archive) url.searchParams.set('view', 'library');
  return url;
}
