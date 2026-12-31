import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { createServer, request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { dirname, extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pageAtPath } from '../public/routes.mjs';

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
const port = Number(process.env.UI_PORT || 4179);
const apiUrl = process.env.API_URL ? new URL(process.env.API_URL) : null;
const publicDir = resolve(dirname(fileURLToPath(import.meta.url)), '../public');

function proxyApi(req, res) {
  const target = new URL(req.url, apiUrl);
  const send = target.protocol === 'https:' ? httpsRequest : httpRequest;
  const upstream = send(target, {
    method: req.method,
    headers: { ...req.headers, host: target.host },
  }, (proxyRes) => {
    res.writeHead(proxyRes.statusCode ?? 502, proxyRes.headers);
    proxyRes.pipe(res);
  });
  upstream.on('error', (error) => {
    if (!res.headersSent) {
      res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' })
        .end(`API proxy failed (${error.code || error.message})`);
    }
  });
  req.pipe(upstream);
}

const server = createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');
  if (!['GET', 'HEAD'].includes(req.method)) return res.writeHead(405).end();
  try {
    const url = new URL(req.url, 'http://localhost');
    const route = decodeURIComponent(url.pathname);
    if (route.startsWith('/api/')) {
      if (apiUrl) return proxyApi(req, res);
      return res.writeHead(404).end();
    }
    const page = pageAtPath(route);
    const file = resolve(publicDir, page ? 'index.html' : '.' + route);
    if (!file.startsWith(publicDir + sep) || !types[extname(file)]) return res.writeHead(404).end();
    const entry = await stat(file).catch(() => null);
    if (!entry?.isFile()) return res.writeHead(404).end();
    res.writeHead(200, { 'Content-Type': types[extname(file)], 'Content-Length': entry.size });
    if (req.method === 'HEAD') return res.end();
    if (extname(file) === '.html') return res.end(await readFile(file));
    createReadStream(file).on('error', () => res.destroy()).pipe(res);
  } catch (error) {
    if (!res.headersSent) res.writeHead(error instanceof URIError ? 400 : 500);
    res.end();
  }
});

server.listen(port, host, () => {
  const mode = apiUrl ? `proxying /api/* to ${apiUrl.origin}` : 'static catalog-only (set API_URL to proxy /api/*)';
  console.log(`Chorale Online UI · http://${host}:${server.address().port} (${mode})`);
});
