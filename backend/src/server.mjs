import { readFile, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { dirname, extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { catalogResponse, shuffleCatalog } from 'chorale-online-ui/catalog';
import { pageAtPath, pagePaths } from 'chorale-online-ui/routes';
import pg from 'pg';
import { openArchive } from './archive.mjs';
import { clampLimit, postgresArchive } from './archive-postgres.mjs';
import { scoreDownloads } from './score-downloads.mjs';

const publicDir = dirname(fileURLToPath(import.meta.resolve('chorale-online-ui/catalog.json')));
const catalog = JSON.parse(await readFile(resolve(publicDir, 'catalog.json'), 'utf8'));
const scoreDir = resolve(publicDir, 'scores') + sep;
const download = await scoreDownloads(publicDir, process.env);
const pool = process.env.DATABASE_URL && new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  connectionTimeoutMillis: 3_000,
  statement_timeout: 8_000,
});
if (pool) pool.on('error', (error) => console.error('Postgres connection error:', error.message));
const database = pool ? postgresArchive(pool) : null;
const localArchivePath = fileURLToPath(new URL('../../.state/archive.sqlite', import.meta.url));
const archive = database ? null : openArchive(process.env.CHORALE_ARCHIVE ?? localArchivePath);
const types = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
};
const host = '127.0.0.1';
const port = Number(process.env.PORT || 4178);
const json = (res, data) => res.writeHead(200, { 'Content-Type': types['.json'] }).end(JSON.stringify(data));

const server = createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  const localPort = req.socket.localPort;
  const allowedHosts = [host + ':' + localPort, 'localhost:' + localPort, host, 'localhost'];
  if (!allowedHosts.includes(req.headers.host) || req.headers['sec-fetch-site'] === 'cross-site') {
    return res.writeHead(403).end('Local access only');
  }
  if (!['GET', 'HEAD'].includes(req.method)) return res.writeHead(405).end();
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/api/archive/shuffle' || url.pathname === '/api/discovery') {
      const limit = clampLimit(url.searchParams.get('limit'));
      const data = database ? await database.random(limit) : archive
        ? { info: archive.info, ...archive.random(limit) } : { info: null, results: [] };
      if (data.info) return json(res, { source: 'archive', ...data });
      const results = shuffleCatalog(catalog, limit).map(({ id, title, composer, work }) => ({ id, title, composer, work }));
      return json(res, { source: 'curated', info: null, results });
    }
    if (url.pathname === '/api/search') {
      const page = Math.min(12_000, Math.max(1, Number.parseInt(url.searchParams.get('page'), 10) || 1));
      const query = url.searchParams.get('q') ?? '';
      const data = database ? await database.find(query, page) : archive
        ? { info: archive.info, ...archive.search(query, page) } : { info: null, results: [], matches: 0 };
      if (data.info) return json(res, { source: 'archive', page, ...data });
      return json(res, catalogResponse(catalog, url));
    }
    if (url.pathname === '/api/archive') {
      const page = Math.min(12_000, Math.max(1, Number.parseInt(url.searchParams.get('page'), 10) || 1));
      const query = url.searchParams.get('q') ?? '';
      const data = database ? await database.find(query, page) : {
        info: archive?.info ?? null,
        ...archive?.search(query, page),
      };
      return json(res, { page, ...data });
    }
    const route = decodeURIComponent(url.pathname);
    if (route.startsWith('/api/archive/')) {
      const id = route.slice('/api/archive/'.length);
      if (!id || id.includes('/')) return res.writeHead(404).end();
      const data = database ? await database.get(id)
        : archive ? { info: archive.info, result: archive.get(id) } : { info: null, result: null };
      if (!data.result) return res.writeHead(404).end();
      return json(res, data);
    }
    if (route.startsWith('/api/download/')) return await download(req, res, route.slice('/api/download/'.length), true);
    const page = pageAtPath(route);
    if (page && url.pathname !== pagePaths[page]) {
      return res.writeHead(308, { Location: pagePaths[page] + url.search }).end();
    }
    const file = resolve(publicDir, page ? 'index.html' : '.' + route);
    if (file.startsWith(scoreDir)) return await download(req, res, file.slice(scoreDir.length), false);
    if (!file.startsWith(publicDir + sep) || !types[extname(file)]) return res.writeHead(404).end();
    const entry = await stat(file).catch(() => null);
    if (!entry?.isFile()) return res.writeHead(404).end();
    if (file === resolve(publicDir, 'catalog.json')) res.setHeader('X-Chorale-Download-API', '1');
    res.writeHead(200, { 'Content-Type': types[extname(file)], 'Content-Length': entry.size });
    if (req.method === 'HEAD') return res.end();
    if (extname(file) === '.html') return res.end(await readFile(file));
    createReadStream(file).on('error', () => res.destroy()).pipe(res);
  } catch (error) {
    if (!res.headersSent) res.writeHead(error instanceof URIError ? 400 : 500);
    res.end();
    if (!(error instanceof URIError)) console.error(error);
  }
});
server.listen(port, host, () => console.log('Chorale Online · http://' + host + ':' + server.address().port));
