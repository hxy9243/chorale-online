import { readFile, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { dirname, extname, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { catalogResponse, clampLimit, clampPage } from 'chorale-online-ui/catalog';
import { collections } from 'chorale-online-ui/collections';
import { discoveryResponse } from 'chorale-online-ui/discovery-search';
import { pageAtPath, pagePaths } from 'chorale-online-ui/routes';
import pg from 'pg';
import { openArchive } from './archive.mjs';
import { postgresArchive } from './archive-postgres.mjs';
import { musicXmlToAbc } from './score-converter.mjs';
import { downloadLimiter, scoreDownloads } from './score-downloads.mjs';

const types = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
  '.mp3': 'audio/mpeg',
};
const host = '127.0.0.1';
const json = (res, data) => res.writeHead(200, { 'Content-Type': types['.json'] }).end(JSON.stringify(data));

function positiveInteger(value, fallback) {
  const number = Number(value ?? fallback);
  return Number.isSafeInteger(number) && number > 0 ? number : fallback;
}

export async function createAppServer({
  publicDir = dirname(fileURLToPath(import.meta.resolve('chorale-online-ui/catalog.json'))),
  database = null,
  archive = null,
  env = process.env,
} = {}) {
  const catalog = JSON.parse(await readFile(resolve(publicDir, 'catalog.json'), 'utf8'));
  const scoreDir = resolve(publicDir, 'scores') + sep;
  const download = await scoreDownloads(publicDir, env);
  const archiveLimit = positiveInteger(env.ARCHIVE_RATE_LIMIT, 120);
  const archiveWindowMs = positiveInteger(env.ARCHIVE_RATE_WINDOW_SECONDS, 60) * 1000;
  const consumeArchive = downloadLimiter(archiveLimit, archiveWindowMs);

  const checkArchiveRate = (req, res) => {
    if (req.method !== 'GET') return true;
    const retryAfter = consumeArchive(req.socket.remoteAddress);
    if (!retryAfter) return true;
    res.writeHead(429, { 'Retry-After': retryAfter, 'Content-Type': 'text/plain; charset=utf-8' })
      .end('Archive request limit reached.');
    return false;
  };

  const curatedShuffle = (limit) => catalogResponse(catalog, new URL(`/api/discovery?limit=${limit}`, 'http://localhost'));
  const collectionArchiveIds = collections.flatMap(({ pieces }) => pieces.map(({ openmusic }) => openmusic).filter(Boolean));

  return createServer(async (req, res) => {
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
      const route = decodeURIComponent(url.pathname);
      if (route === '/api/archive/shuffle' || route === '/api/discovery') {
        if (!checkArchiveRate(req, res)) return;
        const limit = clampLimit(url.searchParams.get('limit'));
        let data = { info: null, results: [] };
        try {
          if (database) data = await database.random(limit);
          else if (archive?.info) data = { info: archive.info, ...archive.random(limit) };
        } catch (error) {
          console.error('Archive shuffle fallback:', error.message);
        }
        if (data.info) return json(res, { source: 'archive', ...data });
        return json(res, curatedShuffle(limit));
      }
      if (route === '/api/search') {
        if (!checkArchiveRate(req, res)) return;
        if (url.searchParams.get('browse') === '1') {
          let browsed;
          try {
            if (database?.browse) browsed = await database.browse(url.searchParams);
            else if (archive?.info) browsed = { info: archive.info, ...archive.browse(url.searchParams) };
          } catch (error) {
            console.error('Catalog browse fallback:', error.message);
          }
          return json(res, discoveryResponse(catalog, url.searchParams, browsed));
        }
        const page = clampPage(url.searchParams.get('page'));
        const query = url.searchParams.get('q') ?? '';
        let data = { info: null, results: [], matches: 0 };
        try {
          if (database) data = await database.find(query, page);
          else if (archive?.info) data = { info: archive.info, ...archive.search(query, page) };
        } catch (error) {
          console.error('Archive search fallback:', error.message);
        }
        if (data.info) return json(res, { source: 'archive', page, ...data });
        return json(res, catalogResponse(catalog, url));
      }
      if (route === '/api/collections/availability') {
        if (!checkArchiveRate(req, res)) return;
        return json(res, await database?.availability?.(collectionArchiveIds) ?? { results: [] });
      }
      if (route === '/api/archive') {
        if (!checkArchiveRate(req, res)) return;
        const page = clampPage(url.searchParams.get('page'));
        const query = url.searchParams.get('q') ?? '';
        const data = database ? await database.find(query, page)
          : archive?.info ? { info: archive.info, ...archive.search(query, page) }
          : { info: null, results: [], matches: 0 };
        return json(res, { page, ...data });
      }
      if (route.startsWith('/api/archive/')) {
        if (!checkArchiveRate(req, res)) return;
        const rest = route.slice('/api/archive/'.length);
        if (rest.endsWith('/abc')) {
          const id = rest.slice(0, -'/abc'.length);
          if (!id || id.includes('/') || id.length > 220) return res.writeHead(404).end();
          if (!database?.getFile) return res.writeHead(404).end();
          const file = await database.getFile(id);
          if (!file) return res.writeHead(404).end();
          let abc = file.abc;
          if (!abc) {
            const record = await database.get(id);
            try {
              abc = await musicXmlToAbc(file.mxl, record.result ?? {});
            } catch (error) {
              console.error('MusicXML conversion failed for', id, error.message);
              return res.writeHead(422, { 'Content-Type': 'text/plain; charset=utf-8' })
                .end('Score file could not be converted to ABC.');
            }
            await database.cacheAbc?.(id, abc).catch(() => {});
          }
          const body = Buffer.from(abc, 'utf8');
          res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Content-Length': body.length });
          return res.end(req.method === 'HEAD' ? undefined : body);
        }
        const id = rest;
        if (!id || id.includes('/') || id.length > 220) return res.writeHead(404).end();
        const data = database ? await database.get(id)
          : archive?.info ? { info: archive.info, result: archive.get(id) }
          : { info: null, result: null };
        if (!data.result || data.result.license_conflict === 'true') return res.writeHead(404).end();
        return json(res, data);
      }
      if (route.startsWith('/api/download/')) return await download(req, res, route.slice('/api/download/'.length), true);
      const page = pageAtPath(route);
      const pagePath = page === 'collections' ? route.replace(/\/$/, '') : pagePaths[page];
      if (page && url.pathname !== pagePath) {
        return res.writeHead(308, { Location: pagePath + url.search }).end();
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
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const pool = process.env.DATABASE_URL && new pg.Pool({
    connectionString: process.env.DATABASE_URL,
    connectionTimeoutMillis: 3_000,
    statement_timeout: 8_000,
  });
  if (pool) pool.on('error', (error) => console.error('Postgres connection error:', error.message));
  const database = pool ? postgresArchive(pool) : null;
  const localArchivePath = fileURLToPath(new URL('../../.state/archive.sqlite', import.meta.url));
  const archive = database ? null : openArchive(process.env.CHORALE_ARCHIVE ?? localArchivePath);
  const port = Number(process.env.PORT || 4178);
  let archiveStatus;
  if (database) {
    try {
      const { rows: [info] } = await pool.query('SELECT source, count FROM archive_info');
      archiveStatus = info
        ? `Archive backend: Postgres (${info.source}/${info.count})`
        : 'WARN Archive backend: Postgres connected but archive_info is empty';
    } catch (error) {
      archiveStatus = `WARN Archive backend: Postgres unavailable (${error.code || 'connection error'})`;
    }
  } else if (archive?.info) {
    archiveStatus = `WARN Archive backend: SQLite fallback (${archive.info.source}/${archive.info.count}) — DATABASE_URL not set`;
  } else {
    archiveStatus = 'WARN Archive backend: curated-only — DATABASE_URL not set';
  }
  const server = await createAppServer({ database, archive });
  server.listen(port, host, () => {
    console.log('Chorale Online · http://' + host + ':' + server.address().port);
    console.log(archiveStatus);
  });
}
