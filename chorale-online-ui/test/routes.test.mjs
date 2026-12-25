import assert from 'node:assert/strict';
import test from 'node:test';
import { pageAtPath, readRoute, routeUrl } from '../public/routes.mjs';

const base = 'http://127.0.0.1:4178/';

test('site paths and reader links survive direct navigation', () => {
  assert.equal(pageAtPath('/about/'), 'about');
  assert.equal(pageAtPath('/studio'), 'studio');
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
});

test('standalone routes stay inside the same HTML file', () => {
  const file = 'file:///tmp/Chorale-Online.html';
  const studio = routeUrl(file, 'studio', { score: 'bach-bwv846' }, true);
  assert.equal(studio.href, file + '?score=bach-bwv846&view=abc');
  assert.equal(readRoute(studio, true).page, 'studio');
  assert.equal(routeUrl(studio, 'landing', {}, true).href, file);
  assert.equal(readRoute(routeUrl(file, 'about', {}, true), true).page, 'about');
});
