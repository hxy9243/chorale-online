import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { downloadLimiter } from '../src/score-downloads.mjs';

test('download quota is independent per client and resets at expiry', () => {
  let time = 0;
  const consume = downloadLimiter(2, 60_000, () => time);
  assert.equal(consume('client-one'), 0);
  assert.equal(consume('client-one'), 0);
  assert.equal(consume('client-one'), 60);
  assert.equal(consume('client-two'), 0);
  time = 59_001;
  assert.equal(consume('client-one'), 1);
  time = 60_000;
  assert.equal(consume('client-one'), 0);
});

test('reviewed attachments and reader files share the HTTP download quota', { timeout: 10_000 }, async () => {
  const entry = fileURLToPath(new URL('../src/server.mjs', import.meta.url));
  const server = spawn(process.execPath, [entry], {
    env: { ...process.env, PORT: '0', DATABASE_URL: '', DOWNLOAD_RATE_LIMIT: '2', DOWNLOAD_RATE_WINDOW_SECONDS: '60' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const exit = once(server, 'exit');
  const stdout = createInterface({ input: server.stdout });
  try {
    const base = await Promise.race([
      once(stdout, 'line').then(([line]) => new URL(line.split(' · ')[1])),
      exit.then(([code]) => { throw new Error(`Server exited before startup (${code})`); }),
    ]);
    const get = (path, options) => fetch(new URL(path, base), options);
    const xmlPath = '/api/download/bach-bwv846.musicxml';
    const abcPath = '/scores/bach-bwv846.abc';
    assert.equal((await get('/catalog.json')).headers.get('X-Chorale-Download-API'), '1');
    assert.equal((await get('/api/download/unreviewed.musicxml')).status, 404);
    const head = await get(xmlPath, { method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.equal(await head.text(), '');

    const [xml, abc] = await Promise.all([get(xmlPath), get(abcPath)]);
    assert.equal(xml.status, 200);
    assert.equal(xml.headers.get('Content-Disposition'), 'attachment; filename="bach-bwv846.musicxml"');
    const content = await xml.text();
    assert.match(content, /<pitch>/);
    assert.match(content, /<source>Bach-Gesellschaft Ausgabe/);
    assert.equal(abc.status, 200);
    assert.match(await abc.text(), /^X:1/m);

    const blocked = await get('/api/download/bach-bwv846.abc', { headers: { 'X-Forwarded-For': '192.0.2.1' } });
    assert.equal(blocked.status, 429);
    assert.match(blocked.headers.get('Retry-After'), /^[1-9]\d*$/);
    assert.equal((await get('/%73cores/bach-bwv846.abc')).status, 429);
    assert.equal((await get('/api/archive')).status, 200);
  } finally {
    stdout.close();
    server.kill();
    await exit;
  }
});
