import { maxPage } from './catalog.mjs';
import { collections } from './collections.mjs';
import { browsePageSize, browseParams, facetKeys, facets } from './discovery-search.mjs';
import { getResource } from './preview.mjs';
import { createScoreThumbnail } from './score-thumbnail.mjs';

export const MAX_EXPANDED_SCORES = 20;

const $ = (id) => document.getElementById(id);
const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
};
const link = (className, text, href) => {
  const node = el('a', className, text);
  node.href = href;
  return node;
};
const number = (value) => value.toLocaleString();

function scoreRow({ title, work, subtitle, scope, action, href, newTab, start, thumb }) {
  const row = el('li', 'discover-score-row');
  const copy = el('div', 'discover-score-copy');
  copy.append(el('h3', '', title));
  const meta = el('p');
  meta.append(el('span', 'discover-mobile-work', work ? work + ' · ' : ''), subtitle);
  if (start) meta.append(el('span', 'discover-start', 'Start here'));
  copy.append(meta);
  const actions = el('div', 'discover-score-actions');
  if (scope) actions.append(el('span', 'discover-scope', scope));
  const open = link('button', action, href);
  if (newTab) {
    open.target = '_blank';
    open.rel = 'noopener';
  }
  open.setAttribute('aria-label', action + ' — ' + title + (newTab ? ' (opens in a new tab)' : ''));
  actions.append(open);
  const leading = thumb ?? el('span', 'discover-work-number', work);
  row.append(leading, copy, actions);
  return row;
}

export function visibleCollectionPieces(pieces, limit = MAX_EXPANDED_SCORES) {
  const items = Array.isArray(pieces) ? pieces : [];
  const visible = items.slice(0, limit);
  return {
    visible,
    total: items.length,
    capped: items.length > limit,
  };
}

function scopeFor(score, source) {
  if (source === 'curated') return 'Reviewed excerpt';
  if (score.available === true) return 'Archive score';
  if (score.available === false) return 'Catalog record';
  return 'Archive';
}

export function initLanding(siteUrl, navigateSearch) {
  const form = $('landingSearchForm');
  const input = $('landingSearch');
  const heading = $('landingCollectionTitle');
  const shuffle = $('shuffleScores');
  const status = $('landingStatus');
  const list = $('landingScores');
  const pagination = $('landingPagination');
  const prev = $('landingPrevPage');
  const next = $('landingNextPage');
  const facetRoot = $('discoverFacets');
  const chips = $('discoverChips');
  const menus = new Map();
  const details = $('collectionDetail');
  let params = new URLSearchParams();
  let discovery;
  let defaultFacets;
  let availableRecords;
  let token = 0;
  let jumpToResults = false;

  function searchWith(nextParams) {
    nextParams.delete('view');
    navigateSearch(nextParams);
  }

  function resultRow(score, source) {
    const reviewed = source === 'curated';
    const scope = scopeFor(score, source);
    const work = score.work || [score.opus && 'Op. ' + score.opus, score.work_number && 'No. ' + score.work_number]
      .filter(Boolean).join(' ');
    const thumb = createScoreThumbnail({
      scoreId: reviewed ? score.id : undefined,
      archiveId: reviewed ? undefined : score.id,
      available: score.available,
      getResource,
    });
    return scoreRow({
      title: score.title, work, scope, thumb,
      subtitle: [score.composer, score.instrument ?? score.instruments, score.period ?? score.era]
        .filter(Boolean).join(' · '),
      action: scope === 'Catalog record' ? 'View record' : 'Open in Studio',
      href: siteUrl('studio', reviewed ? { score: score.id } : { archive: score.id }),
      newTab: true,
    });
  }

  function loadAvailability() {
    availableRecords ??= getResource('/api/collections/availability').then(async (response) => {
      if (!response.ok) return new Map();
      const data = await response.json();
      return new Map(data.results.map((record) => [record.id, record]));
    }).catch(() => new Map());
    return availableRecords;
  }

  function renderCollectionPieces(rows, collection, availability, eager = false) {
    const { visible } = visibleCollectionPieces(collection.pieces);
    rows.replaceChildren(...visible.map((piece, index) => {
      const archive = availability.get(piece.openmusic);
      const fallback = new URLSearchParams({ q: piece.query ?? piece.work, composer: collection.composer });
      const thumb = createScoreThumbnail({
        scoreId: piece.score,
        archiveId: archive ? archive.id : piece.openmusic,
        available: archive ? archive.available : undefined,
        eager,
        getResource,
      });
      return scoreRow({
        title: piece.title, work: piece.work, subtitle: piece.instrument, start: index === 0, thumb,
        scope: piece.score ? 'Reviewed excerpt' : archive ? (archive.available ? 'Archive score' : 'Catalog record') : '',
        action: piece.score || archive?.available ? 'Open in Studio' : archive ? 'View record' : 'Find editions',
        href: piece.score ? siteUrl('studio', { score: piece.score })
          : archive ? siteUrl('studio', { archive: archive.id }) : siteUrl('search', { params: fallback }),
        newTab: Boolean(piece.score || archive),
      });
    }));
  }

  function createCollectionGrid(gridEl, panelEl, list, panelPrefix) {
    let expandedId = null;
    let expandToken = 0;

    function setExpanded(collectionId) {
      expandedId = collectionId;
      for (const btn of gridEl.querySelectorAll('button.collection-card')) {
        const isCurrent = btn.dataset.composer === expandedId;
        btn.setAttribute('aria-expanded', String(isCurrent));
      }
      if (!expandedId) {
        panelEl.hidden = true;
        panelEl.replaceChildren();
        return;
      }
      const collection = list.find(({ id }) => id === expandedId);
      if (!collection) {
        panelEl.hidden = true;
        panelEl.replaceChildren();
        return;
      }
      const currentToken = ++expandToken;
      const { visible, total, capped } = visibleCollectionPieces(collection.pieces);
      panelEl.dataset.composer = collection.id;
      const header = el('header', 'collection-expanded-head');
      const headCopy = el('div', 'collection-expanded-copy');
      headCopy.append(
        el('p', 'collection-category', collection.category),
        el('h3', '', collection.title),
        el('p', 'collection-copy', collection.intro),
      );
      const headActions = el('div', 'collection-expanded-actions');
      const composer = new URLSearchParams({ composer: collection.composer });
      headActions.append(
        link('discover-link', 'Browse all ' + collection.title.replace(/ Essentials$/, '') + ' scores ↗',
          siteUrl('search', { params: composer })),
      );
      const closeBtn = el('button', 'button collection-close', 'Close');
      closeBtn.type = 'button';
      closeBtn.setAttribute('aria-label', 'Close ' + collection.title);
      closeBtn.addEventListener('click', () => {
        const trigger = gridEl.querySelector(`button.collection-card[data-composer="${collection.id}"]`);
        setExpanded(null);
        trigger?.focus();
      });
      headActions.append(closeBtn);
      header.append(headCopy, headActions);

      const rows = el('ol', 'discover-score-list');
      const children = [header, rows];
      if (capped) {
        children.push(el('p', 'collection-cap-note', `Showing ${visible.length} of ${total}`));
      }
      panelEl.replaceChildren(...children);
      panelEl.hidden = false;

      renderCollectionPieces(rows, collection, new Map(), true);
      loadAvailability().then((availability) => {
        if (currentToken === expandToken && expandedId === collection.id && availability.size) {
          renderCollectionPieces(rows, collection, availability, true);
        }
      });
    }

    function collectionCard(collection) {
      const card = el('button', 'collection-card');
      card.type = 'button';
      card.dataset.composer = collection.id;
      card.setAttribute('aria-expanded', 'false');
      card.setAttribute('aria-controls', panelPrefix);
      const copy = el('div');
      const name = el('h3');
      name.append(collection.title.replace(/ Essentials$/, ''), el('br'), 'Essentials');
      copy.append(el('p', 'collection-category', collection.category), name, el('p', 'collection-copy', collection.blurb));
      const footer = el('span', 'collection-card-footer');
      const arrow = el('span', 'collection-card-arrow', '↓');
      arrow.setAttribute('aria-hidden', 'true');
      footer.append(collection.pieces.length + ' pieces', arrow);
      card.append(copy, footer);
      card.addEventListener('click', () => {
        setExpanded(expandedId === collection.id ? null : collection.id);
      });
      return card;
    }

    gridEl.replaceChildren(...list.map(collectionCard));
  }

  createCollectionGrid($('featuredCards'), $('featuredCollectionPanel'), collections.slice(0, 2), 'featuredCollectionPanel');
  createCollectionGrid($('allCollectionCards'), $('allCollectionPanel'), collections, 'allCollectionPanel');

  async function showCollection(slug) {
    const request = ++token;
    const collection = collections.find(({ id }) => id === slug);
    $('collectionsIndex').hidden = Boolean(slug);
    details.hidden = !slug;
    if (!slug) return;
    const back = link('discover-link', '← Collections', siteUrl('collections'));
    if (!collection) {
      details.replaceChildren(back, el('h1', 'collections-heading', 'Collection not found'));
      return;
    }
    document.title = collection.title + ' · Chorale Online';
    const banner = el('header', 'collection-banner');
    banner.dataset.composer = collection.id;
    banner.append(el('p', 'collection-category', collection.category), el('h1', '', collection.title),
      el('p', 'collection-copy', collection.intro), el('p', 'collection-piece-count', collection.pieces.length + ' pieces'));
    const readingOrder = el('div', 'discover-section-head');
    const composer = new URLSearchParams({ composer: collection.composer });
    readingOrder.append(el('h2', '', 'Reading order'),
      link('discover-link', 'Browse all ' + collection.title.replace(/ Essentials$/, '') + ' scores ↗',
        siteUrl('search', { params: composer })));
    const rows = el('ol', 'discover-score-list');
    const { visible, total, capped } = visibleCollectionPieces(collection.pieces);
    const children = [back, banner, readingOrder, rows];
    if (capped) children.push(el('p', 'collection-cap-note', `Showing ${visible.length} of ${total}`));
    details.replaceChildren(...children);

    renderCollectionPieces(rows, collection, new Map());
    const availability = await loadAvailability();
    if (request === token && availability.size) renderCollectionPieces(rows, collection, availability);
  }

  for (const key of facetKeys) {
    const menu = el('details', 'discover-facet');
    menu.name = 'discovery-filters';
    const summary = el('summary');
    summary.append(facets[key], el('span', 'discover-chevron'));
    const popover = el('div', 'discover-facet-options');
    const filter = el('input', 'discover-option-search');
    filter.type = 'search';
    filter.placeholder = 'Find options';
    filter.setAttribute('aria-label', 'Find ' + facets[key].toLowerCase() + ' options');
    const choices = el('div', 'discover-facet-choices');
    popover.append(filter, choices);
    menu.append(summary, popover);
    facetRoot.append(menu);
    menus.set(key, { menu, summary, choices, filter });
    filter.addEventListener('input', () => {
      for (const label of choices.children) {
        label.hidden = !label.textContent.toLowerCase().includes(filter.value.trim().toLowerCase());
      }
    });
    menu.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape' || !menu.open) return;
      event.preventDefault();
      menu.open = false;
      summary.focus();
    });
  }

  document.addEventListener('click', (event) => {
    for (const { menu } of menus.values()) {
      if (menu.open && !menu.contains(event.target)) menu.open = false;
    }
  });

  function updateChips() {
    const { selected, query } = browseParams(params);
    chips.replaceChildren();
    function addChip(label, key) {
      const button = el('button', 'discover-chip', label + ' ×');
      button.type = 'button';
      button.setAttribute('aria-label', 'Remove ' + (key === 'q' ? 'search text' : facets[key] + ' filter for ' + label));
      button.addEventListener('click', () => {
        const nextParams = new URLSearchParams(params);
        nextParams.delete(key, label);
        nextParams.delete('page');
        searchWith(nextParams);
        (menus.get(key)?.summary ?? input).focus();
      });
      chips.append(button);
    }
    if (query) addChip(query, 'q');
    for (const key of facetKeys) {
      for (const selectedValue of selected[key]) addChip(selectedValue, key);
      menus.get(key).menu.toggleAttribute('data-active', selected[key].length > 0);
    }
    if (chips.childElementCount) chips.append(link('discover-link', 'Clear all', siteUrl('search')));
    chips.hidden = !chips.childElementCount;
  }

  function updateOptions(options = {}) {
    const { selected } = browseParams(params);
    for (const [key, { choices, filter, summary }] of menus) {
      const focused = choices.contains(document.activeElement) && document.activeElement.value;
      const available = new Map((options[key] ?? []).map((item) => [item.label.toLowerCase(), item]));
      for (const value of selected[key]) {
        if (!available.has(value.toLowerCase())) available.set(value.toLowerCase(), { label: value, count: 0 });
      }
      const items = [...available.values()].sort((a, b) => a.label.localeCompare(b.label));
      choices.replaceChildren();
      for (const { label, count } of items) {
        const row = el('label');
        const option = el('input');
        option.type = 'checkbox';
        option.value = label;
        option.checked = selected[key].some((value) => value.toLowerCase() === label.toLowerCase());
        row.hidden = !label.toLowerCase().includes(filter.value.trim().toLowerCase());
        option.addEventListener('change', () => {
          const nextParams = searchInputParams();
          for (const value of nextParams.getAll(key)) {
            if (value.toLowerCase() === label.toLowerCase()) nextParams.delete(key, value);
          }
          if (option.checked) nextParams.append(key, label);
          searchWith(nextParams);
        });
        const countLabel = el('span', 'discover-count', number(count));
        countLabel.setAttribute('aria-hidden', 'true');
        row.append(option, el('span', '', label), countLabel);
        choices.append(row);
        if (focused === label && !row.hidden) option.focus({ preventScroll: true });
      }
      if (!items.length) choices.append(el('p', 'discover-status', 'No options available'));
      if (focused && !choices.contains(document.activeElement)) summary.focus({ preventScroll: true });
    }
  }

  function searchInputParams() {
    const nextParams = new URLSearchParams(params);
    const query = input.value.trim();
    if (query) nextParams.set('q', query);
    else nextParams.delete('q');
    nextParams.delete('page');
    return nextParams;
  }

  function renderResults(data, searching) {
    const reviewed = data.reviewed ?? [];
    list.replaceChildren(...reviewed.map((score) => resultRow(score, 'curated')),
      ...data.results.map((score) => resultRow(score, data.source)));
    $('landingAttribution').hidden = data.source !== 'archive' || data.info?.source !== 'pdmx';
    if (!searching) {
      status.textContent = data.results.length ? '' : 'No scores are available.';
      return;
    }
    const total = data.matches + (data.reviewedMatches ?? 0);
    const pages = Math.min(maxPage, Math.max(1, Math.ceil(data.matches / browsePageSize)));
    const count = total === 1 ? '1 score found' : number(total) + ' scores found';
    status.textContent = !total ? 'No scores match your search.'
      : !list.childElementCount ? 'No results on this page.'
        : (data.keyFallback ? 'No exact key match. Showing the same note name and mode. ' : '') + count;
    pagination.hidden = pages <= 1;
    prev.disabled = data.page <= 1;
    next.disabled = data.page >= pages;
    $('landingPageLabel').textContent = number(data.page) + ' / ' + number(pages);
    updateOptions(data.facets);
    if (jumpToResults) {
      jumpToResults = false;
      heading.focus({ preventScroll: true });
      heading.scrollIntoView({ block: 'start' });
    }
  }

  async function show(page, nextParams = new URLSearchParams(), shuffling = false) {
    if (page === 'collections') {
      jumpToResults = false;
      return showCollection(nextParams);
    }
    const request = ++token;
    const searching = page === 'search';
    params = new URLSearchParams(searching ? nextParams : undefined);
    input.value = browseParams(params).query;
    $('landing').classList.toggle('discover-searching', searching);
    $('discoverTitle').textContent = searching ? 'Search scores' : 'Chorale Online';
    $('discoverIntro').hidden = searching;
    $('featuredCollections').hidden = searching;
    $('reviewedShortcut').hidden = searching;
    heading.textContent = searching ? 'Scores' : 'Explore more scores';
    shuffle.hidden = searching;
    shuffle.disabled = shuffling;
    pagination.hidden = true;
    $('landingAttribution').hidden = true;
    updateChips();

    if (!searching) {
      defaultFacets ??= getResource('/api/search?browse=1').then((response) => {
        if (!response.ok) throw new Error('Filters unavailable');
        return response.json();
      }).catch(() => { defaultFacets = null; return {}; });
      defaultFacets.then((data) => { if (request === token) updateOptions(data.facets); });
      if (discovery && !shuffling) {
        renderResults(discovery, false);
        return;
      }
    }
    list.replaceChildren();
    status.textContent = searching ? 'Searching…' : 'Loading scores…';
    const options = new URLSearchParams(params);
    options.set('browse', '1');
    try {
      const response = await getResource(searching ? '/api/search?' + options
        : shuffling ? '/api/archive/shuffle?limit=5' : '/api/discovery?limit=5');
      if (!response.ok) throw new Error('Catalog unavailable');
      const data = await response.json();
      if (request !== token) return;
      if (!searching) {
        if (shuffling && data.results.length > 1 && data.results.length === discovery?.results.length
          && data.results.every(({ id }, index) => id === discovery.results[index].id)) data.results.push(data.results.shift());
        discovery = data;
      }
      renderResults(data, searching);
    } catch {
      if (request === token) {
        status.textContent = 'Could not load scores. Try again.';
        jumpToResults = false;
      }
    } finally {
      if (request === token) shuffle.disabled = false;
    }
  }

  form.addEventListener('submit', (event) => { event.preventDefault(); searchWith(searchInputParams()); });
  shuffle.addEventListener('click', () => show('landing', undefined, true));
  function movePage(offset) {
    const nextParams = new URLSearchParams(params);
    nextParams.set('page', String(browseParams(params).page + offset));
    jumpToResults = true;
    searchWith(nextParams);
  }
  prev.addEventListener('click', () => movePage(-1));
  next.addEventListener('click', () => movePage(1));
  return show;
}
