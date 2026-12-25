import assert from 'node:assert/strict';
import test from 'node:test';
import { initLanding } from '../public/landing.mjs';

function makeElement(tag = 'div') {
  const listeners = new Map();
  const attrs = new Map();
  return {
    tagName: tag.toUpperCase(),
    className: '',
    textContent: '',
    value: '',
    href: '',
    hidden: false,
    disabled: false,
    children: [],
    listeners,
    attrs,
    addEventListener(type, fn) {
      listeners.set(type, [...(listeners.get(type) ?? []), fn]);
    },
    emit(type, event = { preventDefault() {} }) {
      for (const fn of listeners.get(type) ?? []) fn(event);
    },
    setAttribute(name, val) { attrs.set(name, String(val)); },
    removeAttribute(name) { attrs.delete(name); },
    getAttribute(name) { return attrs.get(name) ?? null; },
    append(...nodes) { this.children.push(...nodes); },
    replaceChildren(...nodes) { this.children = nodes; },
    closest() { return null; },
    focus() { this.focused = true; },
    scrollIntoView() { this.scrolled = true; },
    querySelector(selector) {
      return this.slots?.[selector] ?? null;
    },
  };
}

function makeCardTemplate() {
  return {
    content: {
      cloneNode() {
        const link = makeElement('a');
        const thumb = makeElement('div');
        const title = makeElement('h3');
        const composer = makeElement('p');
        const card = makeElement('li');
        card.slots = {
          a: link,
          '.score-thumbnail': thumb,
          '.score-card-title': title,
          '.score-card-composer': composer,
        };
        return card;
      },
    },
  };
}

function setupDom() {
  const els = {
    landingSearchForm: makeElement('form'),
    landingSearch: makeElement('input'),
    landingCollectionTitle: makeElement('h2'),
    shuffleScores: makeElement('button'),
    landingStatus: makeElement('p'),
    landingScores: makeElement('ul'),
    landingPagination: makeElement('div'),
    landingPrevPage: makeElement('button'),
    landingNextPage: makeElement('button'),
    landingPageLabel: makeElement('span'),
    landingAttribution: makeElement('p'),
    scoreCard: makeCardTemplate(),
  };
  els.landingAttribution.hidden = true;
  els.landingPagination.hidden = true;
  globalThis.document = { getElementById: (id) => els[id] ?? null, createElement: makeElement };
  globalThis.window = { matchMedia: () => ({ matches: true }) };
  return els;
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 10));

test('landing renders archive cards with PDMX attribution, disables shuffle in flight, and handles pagination edge cases', async () => {
  const els = setupDom();
  let resolveShuffle;
  const scoreLoads = [];
  const requested = [];
  globalThis.fetch = (path) => {
    requested.push(path);
    if (path === '/api/discovery') {
      return Promise.resolve(Response.json({
        source: 'archive',
        info: { source: 'pdmx', count: 10 },
        results: [{
          id: 'a1', title: 'Symphony No. 5', composer: 'Beethoven',
          opus: '', work_number: '5', era: 'Classical', year: '1808',
          musical_key: 'C minor', instruments: 'Orchestra',
        }],
      }));
    }
    if (path === '/api/archive/shuffle') {
      return new Promise((resolve) => { resolveShuffle = resolve; });
    }
    if (path.includes('q=huge')) {
      return Promise.resolve(Response.json({
        source: 'archive', info: { source: 'openmusic', count: 500_000 },
        page: 12_000, matches: 500_000, keyFallback: true,
        results: [{ id: 'h1', title: 'Work', composer: 'Bach' }],
      }));
    }
    if (path.includes('q=range') && path.includes('page=2')) {
      return Promise.resolve(Response.json({
        source: 'archive', info: { source: 'openmusic', count: 60 },
        page: 2, matches: 60,
        results: Array.from({ length: 25 }, (_, i) => ({ id: `r${i}`, title: `Item ${i}`, composer: 'Bach' })),
      }));
    }
    if (path.includes('q=empty-page')) {
      return Promise.resolve(Response.json({
        source: 'archive', info: { source: 'openmusic', count: 10 },
        page: 3, matches: 10, results: [],
      }));
    }
    return Promise.resolve(Response.json({ source: 'curated', info: null, page: 1, matches: 0, results: [] }));
  };

  try {
    const show = initLanding(
      (id) => { scoreLoads.push(id); return Promise.resolve('X:1\nK:C\nC'); },
      (id) => `/studio?score=${id}`,
      (id) => `/studio?archive=${id}`,
    );
    show();
    await flush();

    // Archive card never loads ABC score, links to /studio?archive=, keeps thumbnail accessible, and formats work_number without opus.
    assert.deepEqual(scoreLoads, []);
    assert.equal(els.landingAttribution.hidden, false);
    const card = els.landingScores.children[0];
    assert.equal(card.slots.a.href, '/studio?archive=a1');
    assert.equal(card.slots['.score-thumbnail'].getAttribute('aria-hidden'), null);
    const thumbWrap = card.slots['.score-thumbnail'].children[0];
    assert.equal(thumbWrap.children[0].textContent, 'Archive · Classical · 1808');
    assert.equal(thumbWrap.children[1].textContent, 'No. 5');

    // Shuffle button disables while in flight and re-enables once resolved.
    els.shuffleScores.emit('click');
    assert.equal(els.shuffleScores.disabled, true);
    resolveShuffle(Response.json({
      source: 'archive', info: { source: 'openmusic', count: 1 },
      results: [{ id: 'a2', title: 'Waltz', composer: 'Chopin' }],
    }));
    await flush();
    assert.equal(els.shuffleScores.disabled, false);
    assert.equal(els.landingAttribution.hidden, true);

    // Search caps pages at 12,000 and formats keyFallback without trailing double period.
    els.landingSearch.value = 'huge';
    els.landingSearchForm.emit('submit');
    await flush();
    assert.equal(els.landingPageLabel.textContent, '12000 / 12,000');
    assert.equal(els.landingNextPage.disabled, true);
    assert.match(els.landingStatus.textContent, /Showing 299,976–299,976 of 500,000 scores$/);

    // Typing a new query hides stale pagination immediately during debounce.
    els.landingSearch.value = 'next';
    els.landingSearch.emit('input');
    assert.equal(els.landingPagination.hidden, true);

    // Out-of-range page message is distinct from zero-match search.
    els.landingSearch.value = 'empty-page';
    els.landingSearchForm.emit('submit');
    await flush();
    assert.equal(els.landingStatus.textContent, 'No results on this page.');
    assert.ok(requested.includes('/api/archive/shuffle'));
  } finally {
    delete globalThis.document;
    delete globalThis.window;
    delete globalThis.fetch;
  }
});
