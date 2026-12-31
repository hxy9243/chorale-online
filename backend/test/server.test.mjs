import assert from 'node:assert/strict';
import test from 'node:test';
import { createAppServer } from '../src/server.mjs';

async function withServer(options, fn) {
  const server = await createAppServer(options);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await fn(base);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

function fakeDatabase(overrides = {}) {
  const sample = {
    id: 'abc123', title: 'Nocturne Op.9 No.2', movement_title: '', composer: 'Frédéric Chopin',
    arranger: '', instruments: 'Piano', year: '1832', musical_key: 'E-flat major',
    opus: '9', work_number: '2', era: 'Romantic', time_signatures: '12/8', license_conflict: 'unknown',
  };
  return {
    async find(query, page) {
      return { info: { source: 'pdmx', count: 100 }, results: [sample], matches: 100, keyFallback: true, query, page };
    },
    async random(limit) {
      return { info: { source: 'pdmx', count: 100 }, results: Array.from({ length: Math.min(limit, 3) }, (_, i) => ({ ...sample, id: `id-${i}` })) };
    },
    async get(id) {
      return { info: { source: 'pdmx', count: 100 }, result: id === 'abc123' ? sample : null };
    },
    ...overrides,
  };
}

test('serves the composer portraits referenced by the collection covers', async () => {
  await withServer({}, async (base) => {
    const css = await (await fetch(`${base}/discovery.css`)).text();
    for (const composer of ['bach', 'chopin', 'schubert', 'mozart', 'beethoven', 'debussy']) {
      const path = `/assets/portraits/${composer}.png`;
      assert.ok(css.includes(path), path);
      const image = await fetch(base + path, { method: 'HEAD' });
      assert.equal(image.status, 200, path);
      assert.equal(image.headers.get('content-type'), 'image/png');
    }
  });
});

test('server routes handle archive search, shuffle, lookup, encoding, and rate limits', async () => {
  await withServer({ database: fakeDatabase(), env: { ARCHIVE_RATE_LIMIT: '10', ARCHIVE_RATE_WINDOW_SECONDS: '60' } }, async (base) => {
    const shuffle = await fetch(`${base}/api/archive/shuffle?limit=2`);
    assert.equal(shuffle.status, 200);
    const shuffleData = await shuffle.json();
    assert.equal(shuffleData.source, 'archive');
    assert.equal(shuffleData.results.length, 2);

    // Percent-encoded shuffle must route to shuffle, not /api/archive/:id.
    const encodedShuffle = await fetch(`${base}/api/archive/%73huffle?limit=1`);
    assert.equal(encodedShuffle.status, 200);
    assert.equal((await encodedShuffle.json()).source, 'archive');

    const discovery = await fetch(`${base}/api/discovery?limit=0`);
    assert.equal(discovery.status, 200);
    assert.equal((await discovery.json()).results.length, 1);

    const search = await fetch(`${base}/api/search?q=chopin&page=99999`);
    assert.equal(search.status, 200);
    const searchData = await search.json();
    assert.equal(searchData.source, 'archive');
    assert.equal(searchData.page, 12_000);
    assert.equal(searchData.keyFallback, true);

    assert.equal((await fetch(`${base}/api/archive/abc123`)).status, 200);
    assert.equal((await fetch(`${base}/api/archive/missing`)).status, 404);
    assert.equal((await fetch(`${base}/api/archive/a/b`)).status, 404);
    assert.equal((await fetch(`${base}/api/archive/${'x'.repeat(221)}`)).status, 404);
    assert.equal((await fetch(`${base}/api/archive/%E0%A4%A`)).status, 400);

    // Exhaust the 10-request archive rate limit (8 GETs used above, 2 remain).
    assert.equal((await fetch(`${base}/api/discovery`)).status, 200);
    assert.equal((await fetch(`${base}/api/discovery`)).status, 200);
    const limited = await fetch(`${base}/api/discovery`);
    assert.equal(limited.status, 429);
    assert.ok(Number(limited.headers.get('Retry-After')) >= 1);
  });
});

test('server serves cached ABC and converts MXL on demand for /api/archive/:id/abc', async () => {
  const cached = 'X:1\nT:Cached\nK:C\nC4|';
  let savedAbc = null;
  const db = fakeDatabase({
    async getFile(id) {
      if (id === 'cached-id') return { mxl: Buffer.from('unused'), abc: cached };
      if (id === 'bad-id') return { mxl: Buffer.from('not xml'), abc: null };
      return null;
    },
    async cacheAbc(id, abc) { savedAbc = { id, abc }; },
  });
  const savedError = console.error;
  console.error = () => {};
  try {
    await withServer({ database: db }, async (base) => {
      const ok = await fetch(`${base}/api/archive/cached-id/abc`);
      assert.equal(ok.status, 200);
      assert.match(ok.headers.get('content-type'), /^text\/plain/);
      assert.equal(await ok.text(), cached);
      assert.equal(savedAbc, null);

      assert.equal((await fetch(`${base}/api/archive/missing/abc`)).status, 404);
      assert.equal((await fetch(`${base}/api/archive/bad-id/abc`)).status, 422);
    });
  } finally {
    console.error = savedError;
  }
});

test('server degrades landing endpoints to curated catalog on missing archive or DB errors', async () => {
  await withServer({ database: null, archive: null }, async (base) => {
    const shuffle = await (await fetch(`${base}/api/archive/shuffle?limit=2`)).json();
    assert.equal(shuffle.source, 'curated');
    assert.equal(shuffle.results.length, 2);
    const search = await (await fetch(`${base}/api/search?q=bach`)).json();
    assert.equal(search.source, 'curated');
    assert.ok(search.results.length >= 1);
    assert.equal((await fetch(`${base}/api/archive/abc123`)).status, 404);
  });

  const failing = fakeDatabase({
    async find() { throw new Error('DB timeout'); },
    async random() { throw new Error('DB down'); },
    async get() { throw new Error('DB down'); },
  });
  const savedError = console.error;
  console.error = () => {};
  try {
    await withServer({ database: failing }, async (base) => {
      const shuffle = await fetch(`${base}/api/archive/shuffle?limit=2`);
      assert.equal(shuffle.status, 200);
      assert.equal((await shuffle.json()).source, 'curated');

      const search = await fetch(`${base}/api/search?q=bach`);
      assert.equal(search.status, 200);
      assert.equal((await search.json()).source, 'curated');

      assert.equal((await fetch(`${base}/api/archive?q=bach`)).status, 500);
      assert.equal((await fetch(`${base}/api/archive/abc123`)).status, 500);
    });
  } finally {
    console.error = savedError;
  }
});
