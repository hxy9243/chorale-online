import assert from 'node:assert/strict';
import test from 'node:test';
import { pageAtPath, readRoute, routeUrl } from '../public/routes.mjs';

const base = 'http://127.0.0.1:4178/';

test('site paths and reader links survive direct navigation', () => {
  assert.equal(pageAtPath('/about/'), 'about');
  assert.equal(pageAtPath('/studio'), 'studio');
  assert.equal(pageAtPath('/collections/chopin/'), 'collections');
  assert.deepEqual(readRoute(new URL('/collections/chopin', base)), { page: 'collections', collection: 'chopin' });
  assert.equal(routeUrl(base, 'collections', { collection: 'bach' }).pathname, '/collections/bach');
  const search = routeUrl(base, 'search', { params: new URLSearchParams('instrument=Piano&form=Nocturne') });
  assert.equal(search.href, base + 'search?instrument=Piano&form=Nocturne');
  assert.equal(pageAtPath('/api/search'), undefined);
  assert.deepEqual(readRoute(new URL('/about', base)), { page: 'about', score: null });
  assert.equal(readRoute(new URL('/?score=bach-bwv846', base)).page, 'library');
  assert.equal(readRoute(new URL('/?view=abc', base)).page, 'studio');

  const studio = routeUrl(base, 'studio', { draft: 'my-draft' });
  assert.equal(studio.pathname + studio.search, '/studio?draft=my-draft');
  assert.equal(readRoute(studio).draft, 'my-draft');
  const reader = routeUrl(studio, 'library', { score: 'bach-bwv846' });
  assert.equal(reader.pathname + reader.search, '/?score=bach-bwv846');
  const archive = routeUrl(base, 'library', { archive: 'abc123' });
  assert.equal(archive.pathname + archive.search, '/?archive=abc123');
  assert.deepEqual(readRoute(archive), { page: 'library', score: null, archive: 'abc123' });
  // Empty archive param still opens library view safely.
  assert.equal(readRoute(new URL('/?archive=', base)).page, 'library');
  // score takes precedence when both score and archive are passed.
  const both = routeUrl(base, 'library', { score: 'bach-bwv846', archive: 'abc123' });
  assert.equal(both.search, '?score=bach-bwv846');
  const studioScore = routeUrl(base, 'studio', { score: 'bach-bwv846' });
  assert.equal(studioScore.pathname + studioScore.search, '/studio?score=bach-bwv846');
  assert.equal(readRoute(studioScore).page, 'studio');
  assert.equal(readRoute(studioScore).score, 'bach-bwv846');
  const studioArchive = routeUrl(base, 'studio', { archive: 'abc123' });
  assert.equal(studioArchive.pathname + studioArchive.search, '/studio?archive=abc123');
  assert.deepEqual(readRoute(studioArchive), { page: 'studio', score: null, draft: null, archive: 'abc123' });
});

test('standalone routes stay inside the same HTML file', () => {
  const file = 'file:///tmp/Chorale-Online.html';
  const studio = routeUrl(file, 'studio', { score: 'bach-bwv846' }, true);
  assert.equal(studio.href, file + '?score=bach-bwv846&view=abc');
  assert.equal(readRoute(studio, true).page, 'studio');
  const archive = routeUrl(file, 'library', { archive: 'abc123' }, true);
  assert.equal(archive.href, file + '?archive=abc123');
  assert.equal(readRoute(archive, true).archive, 'abc123');
  assert.equal(routeUrl(studio, 'landing', {}, true).href, file);
  assert.equal(readRoute(routeUrl(file, 'about', {}, true), true).page, 'about');
  assert.equal(readRoute(routeUrl(file, 'collections', { collection: 'mozart' }, true), true).collection, 'mozart');
});
