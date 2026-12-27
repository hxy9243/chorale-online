import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { JSDOM } from 'jsdom';
import { exportMusicXml } from 'chorale-online-ui/musicxml';
import { withXmlWindow } from './score-converter.mjs';

let xmlWindow;

const media = {
  abc: 'text/plain; charset=utf-8',
  musicxml: 'application/vnd.recordare.musicxml+xml; charset=utf-8',
};

function positiveInteger(value, name, fallback) {
  const number = Number(value ?? fallback);
  if (!Number.isSafeInteger(number) || number < 1) throw new Error(`${name} must be a positive integer`);
  return number;
}

export function downloadLimiter(limit, windowMs, now = () => performance.now()) {
  const windows = new Map();
  let sweepAt = 0;
  return (client) => {
    const time = now();
    if (time >= sweepAt) {
      for (const [key, window] of windows) {
        if (window.expires <= time) windows.delete(key);
      }
      sweepAt = time + windowMs;
    }
    let window = windows.get(client);
    if (!window || window.expires <= time) {
      window = { expires: time + windowMs, count: 0 };
      windows.set(client, window);
    }
    if (window.count >= limit) return Math.ceil((window.expires - time) / 1000);
    window.count++;
    return 0;
  };
}

export async function scoreDownloads(publicDir, env) {
  const limit = positiveInteger(env.DOWNLOAD_RATE_LIMIT, 'DOWNLOAD_RATE_LIMIT', 30);
  const seconds = positiveInteger(env.DOWNLOAD_RATE_WINDOW_SECONDS, 'DOWNLOAD_RATE_WINDOW_SECONDS', 60);
  const consume = downloadLimiter(limit, seconds * 1000);
  const catalog = JSON.parse(await readFile(resolve(publicDir, 'catalog.json'), 'utf8'));
  const reviewed = new Map(catalog.map((work) => [work.id, work]));
  const files = new Map();

  return async (req, res, name, attachment) => {
    const match = /^([a-z\d-]+)\.(abc|musicxml)$/.exec(name);
    const work = reviewed.get(match?.[1]);
    const format = match?.[2];
    if (!work || (!attachment && format !== 'abc')) return res.writeHead(404).end();
    if (req.method === 'GET') {
      const retryAfter = consume(req.socket.remoteAddress);
      if (retryAfter) {
        return res.writeHead(429, { 'Retry-After': retryAfter, 'Content-Type': media.abc }).end('Score request limit reached.');
      }
    }
    let body = files.get(name);
    if (body == null) {
      const abc = await readFile(resolve(publicDir, 'scores', work.id + '.abc'), 'utf8');
      if (format === 'abc') {
        body = abc;
      } else {
        xmlWindow ??= new JSDOM('').window;
        body = withXmlWindow(xmlWindow, () => exportMusicXml(abc, work.title, work));
      }
      files.set(name, body);
    }
    const headers = { 'Content-Type': media[format], 'Content-Length': Buffer.byteLength(body) };
    if (attachment) headers['Content-Disposition'] = `attachment; filename="${name}"`;
    return res.writeHead(200, headers).end(req.method === 'HEAD' ? undefined : body);
  };
}
