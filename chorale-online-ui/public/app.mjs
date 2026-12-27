import { Player, lastIndexAt, scoreTimeline, timeLabel } from './music.mjs';
import { exportMusicXml } from './musicxml.mjs';
import { WaterfallCanvasRenderer } from './vendor/waterfallCanvasRenderer.mjs';
import { recordVideo, recordingType } from './video.mjs';
import { getResource } from './preview.mjs';
import { searchCatalog } from './catalog.mjs';
import { initLanding } from './landing.mjs';
import { pagePaths, readRoute, routeUrl } from './routes.mjs';
import { archiveSource, editionSource, notationSource, sourceUrl } from './score-source.mjs';
import {
  bookmarkedScores, findArchiveRecord, findDraft, migrateTabDrafts, newDraft,
  removeArchiveRecord, saveArchiveRecord, saveDraft, savedArchiveRecords, savedDrafts, setBookmarked,
} from './user-library.mjs';

const $ = (id) => document.getElementById(id);
const h = (tag, classes, value) => {
  const node = document.createElement(tag);
  if (classes) node.className = classes;
  if (value != null) node.textContent = value;
  return node;
};
const iconPaths = {
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4.5 4.5"/>',
  shuffle: '<path d="M3 7h3c5 0 6 10 11 10h4m-4-4 4 4-4 4M3 17h3c2 0 3.4-1.7 4.6-4m2.8-3.2C14.4 8.2 15.5 7 17 7h4m-4-4 4 4-4 4"/>',
  score: '<path d="M5 2.5h10l4 4v15H5zM14.5 2.5V7H19M8 11h8m-8 4h8m-8 4h5"/>',
  piano: '<rect x="2.5" y="5" width="19" height="14" rx="2"/><path d="M7.5 5v14M12 5v14m4.5-14v14M6.5 6v6m4.5-6v6m4.5-6v6"/>',
  code: '<path d="m8 6-6 6 6 6m8-12 6 6-6 6m-3-15-2 18"/>',
  external: '<path d="M13 4h7v7m0-7-9 9m6 0v7H4V7h7"/>',
  note: '<path d="M9 17V5l11-2v12M9 9l11-2"/><ellipse cx="6" cy="17.5" rx="3" ry="2.5"/><ellipse cx="17" cy="15.5" rx="3" ry="2.5"/>',
  download: '<path d="M12 3v12m-4-4 4 4 4-4M4 17v4h16v-4"/>',
  video: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m10 9 5 3-5 3z"/>',
  folder: '<path d="M3 6h7l2 2h9v11H3z"/>',
  play: '<path d="M8 5v14l12-7z"/>',
  pause: '<path d="M8 5h2v14H8zm7 0h2v14h-2z"/>',
  restart: '<path d="M5 5v14m14-13-10 6 10 6z"/>',
  volume: '<path d="M3 9h4l5-4v14l-5-4H3zm13 0a4 4 0 0 1 0 6m2-8a7 7 0 0 1 0 10"/>',
  muted: '<path d="M3 9h4l5-4v14l-5-4H3zm13 1 5 5m0-5-5 5"/>',
  left: '<path d="m14 5-7 7 7 7"/>',
  right: '<path d="m10 5 7 7-7 7"/>',
  close: '<path d="m6 6 12 12m0-12L6 18"/>',
  library: '<path d="M4 4h5v16H4zm7 0h4v16h-4zm5 1 3-1 4 15-3 1z"/>',
  bookmark: '<path d="M6 3h12v18l-6-4-6 4z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
};
function setIcon(node, key) {
  node.querySelector(':scope > svg.icon')?.remove();
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'icon');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.6');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.innerHTML = iconPaths[key];
  node.prepend(svg);
}
document.querySelectorAll('[data-icon]').forEach((node) => setIcon(node, node.dataset.icon));

let catalog = [];
let downloadApi = false;
let catalogRequest;
const scoreCache = new Map();
const studioPlaceholder = { title: 'Studio', composer: '', collection: 'ABC workspace' };
const state = {
  mode: 'library', source: 'curated', tab: 'annotations', studioTab: 'editor', view: 'sheet',
  archive: null, archiveList: [], archiveDetail: null, page: 1, matches: 0, keyFallback: false,
  entry: null, studioOrigin: null, studioDraft: null, sourceAbc: '', timeline: null, position: 0,
  currentEvent: -1, currentMeasure: -1, activeNotes: [],
  rate: 1, muted: false,
};
let audio;
let player;
let waterfall;
let playToken = 0;
let renderToken = 0;
let archiveToken = 0;
let locationToken = 0;
let pendingSearch, pendingDraft, toastTimer, recording;
const notation = $('notation');
const standalone = Boolean(globalThis.choralePreview);
const siteUrl = (page, params) => routeUrl(location.href, page, params, standalone);
const showDiscovery = initLanding(siteUrl, (params) => {
  writeLocation('search', { params });
  openLocation();
});

function draftRoute(draft) {
  if (draft.score) return { score: draft.score };
  if (draft.archive) return { archive: draft.archive };
  return { draft: draft.id };
}

function storeDraft(replaceUrl = true) {
  const draft = state.studioDraft;
  draft.abc = $('abcEditor').value;
  draft.updated = Date.now();
  const saved = saveDraft(draft);
  $('draftStorageStatus').hidden = saved;
  if (!saved) $('draftStorageStatus').textContent = 'Browser storage is unavailable. Download ABC to keep this draft.';
  updatePersonalLibrary();
  if (saved && replaceUrl) writeLocation('studio', draftRoute(draft), true);
  return saved;
}
function pressed(id, active) {
  $(id).classList.toggle('on', active);
  $(id).setAttribute('aria-pressed', String(active));
}
function splitMeta(target, values) {
  target.replaceChildren();
  for (const value of values.filter(Boolean)) {
    if (target.childNodes.length) target.append(h('span', 'dot', '·'));
    target.append(h('span', '', value));
  }
}
function toast(message) {
  const node = $('toast');
  node.textContent = message;
  node.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { node.hidden = true; }, 3600);
}
function safeHttpUrl(value) {
  if (!value || typeof value !== 'string') return '';
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.href : '';
  } catch {
    return '';
  }
}
function sourceLabel(item) {
  if (!item) return '';
  if (item.source === 'dcml-bach-chorales') return 'DCMLab/bach_chorales';
  if (item.source === 'openscore-lieder') return 'OpenScore Lieder';
  if (item.source === 'openscore-string-quartets') return 'OpenScore String Quartets';
  if (item.source === 'pdmx') return 'PDMX';
  if (item.source === 'openmusic') return 'OpenMusic';
  if (safeHttpUrl(item.source)) {
    try { return new URL(item.source).hostname.replace(/^www\./, ''); } catch { /* fall through */ }
  }
  return item.source || '';
}
function licenseBadge(item) {
  const label = item?.license || '';
  if (!label) return null;
  const url = safeHttpUrl(item.license_url);
  if (url) {
    const link = h('a', 'license-badge', label);
    link.href = url;
    link.target = '_blank';
    link.rel = 'noreferrer';
    return link;
  }
  return h('span', 'license-badge', label);
}
function appendLineageRows(dl, item) {
  if (!item) return false;
  let added = false;
  const addRow = (label, valueNode) => {
    dl.append(h('dt', '', label));
    const dd = h('dd');
    if (typeof valueNode === 'string') dd.textContent = valueNode;
    else dd.append(valueNode);
    dl.append(dd);
    added = true;
  };
  const srcName = sourceLabel(item);
  if (srcName) addRow('Source', srcName);
  const badge = licenseBadge(item);
  if (badge) addRow('License', badge);
  const repoUrl = safeHttpUrl(item.source_url || (safeHttpUrl(item.source) ? item.source : ''));
  if (repoUrl) {
    const link = h('a', '', repoUrl.replace(/^https?:\/\//, ''));
    link.href = repoUrl;
    link.target = '_blank';
    link.rel = 'noreferrer';
    addRow('Upstream', link);
  }
  if (item.source_ref) {
    const refText = item.source_ref.length > 12 ? item.source_ref.slice(0, 12) : item.source_ref;
    const refNode = h('span', 'lineage-ref', refText);
    refNode.title = item.source_ref;
    addRow('Commit / ref', refNode);
  }
  if (item.source_path) {
    addRow('File path', h('span', 'lineage-ref', item.source_path));
  }
  if (item.attribution) addRow('Attribution', item.attribution);
  if (item.imported_at) {
    const d = new Date(item.imported_at);
    if (!Number.isNaN(d.getTime())) addRow('Imported', d.toISOString().slice(0, 10));
  }
  return added;
}
function activeStudioLineage() {
  if (state.studioOrigin) return state.studioOrigin;
  if (state.archiveDetail) return state.archiveDetail;
  if (state.studioDraft?.lineage) return state.studioDraft.lineage;
  if (state.studioDraft?.archive) return findArchiveRecord(state.studioDraft.archive);
  return null;
}
function updateStudioLineage() {
  const details = $('studioLineage');
  const summary = $('studioLineageSummary');
  const body = $('studioLineageBody');
  if (state.mode !== 'studio' || state.archiveDetail) {
    details.hidden = true;
    return;
  }
  const item = activeStudioLineage();
  const hasLineage = item && (item.source || item.source_url || item.license || item.source_path || item.attribution);
  summary.replaceChildren();
  body.replaceChildren();
  if (!hasLineage) {
    summary.append(h('span', '', 'Local draft'));
    body.append(h('dt', '', 'Source'), h('dd', '', 'Created or imported in this browser. No upstream archive lineage recorded.'));
    details.open = false;
    details.hidden = false;
    return;
  }
  summary.append(h('span', '', sourceLabel(item) || 'Archive source'));
  const badge = licenseBadge(item);
  if (badge) summary.append(badge);
  if (item.source_ref) {
    const ref = h('span', 'lineage-ref', item.source_ref.slice(0, 7));
    ref.title = item.source_ref;
    summary.append(ref);
  }
  appendLineageRows(body, item);
  details.hidden = false;
}
function labelFor(work) {
  return [work.composer, work.work ?? work.musical_key, work.instruments].filter(Boolean).join(' · ');
}
function draftTitle(abc) {
  return abc.match(/^T:[ \t]*(.+)$/m)?.[1]?.trim();
}

function libraryLink(title, detail, href, icon, current = false) {
  const row = h('li');
  const link = h('a', 'result' + (current ? ' selected' : ''));
  link.href = href;
  if (current) link.setAttribute('aria-current', 'page');
  const tile = h('span', 'tile');
  setIcon(tile, icon);
  const copy = h('span', 'result-copy');
  copy.append(h('strong', '', title));
  if (detail) copy.append(h('small', '', detail));
  link.append(tile, copy);
  row.append(link);
  return row;
}

function updatePersonalLibrary() {
  const bookmarks = new Set(bookmarkedScores());
  const scores = catalog.filter((score) => bookmarks.has(score.id)).map((score) => libraryLink(
    score.title, labelFor(score), siteUrl('studio', { score: score.id }), 'bookmark',
    state.mode === 'studio' && !state.archiveDetail && state.studioOrigin?.id === score.id,
  ));
  if (!scores.length) scores.push(h('li', 'result-empty', 'Bookmark a catalog score to save it here.'));
  $('bookmarkedScores').replaceChildren(...scores);
  const archives = savedArchiveRecords().map((record) => libraryLink(
    record.title, labelFor(record) || 'Catalog record', siteUrl('studio', { archive: record.id }), 'library',
    state.mode === 'studio' && (state.archiveDetail?.id === record.id || state.studioDraft?.archive === record.id),
  ));
  $('savedArchivesSection').hidden = !archives.length;
  $('savedArchives').replaceChildren(...archives);
  const drafts = savedDrafts().map((draft) => libraryLink(draftTitle(draft.abc) || draft.name || 'Untitled draft',
    null, siteUrl('studio', draftRoute(draft)), 'code', !state.archiveDetail && draft.id === state.studioDraft?.id));
  if (!drafts.length) drafts.push(h('li', 'result-empty', 'Edited and imported ABC drafts appear here.'));
  $('savedDrafts').replaceChildren(...drafts);
}

function updateBookmark() {
  const button = $('bookmarkScore');
  const score = state.mode === 'library' && !state.archiveDetail ? state.entry : null;
  button.hidden = !score;
  const saved = score && bookmarkedScores().includes(score.id);
  const label = saved ? 'Remove bookmark' : 'Bookmark score';
  button.setAttribute('aria-pressed', String(Boolean(saved)));
  button.setAttribute('aria-label', label);
  button.title = label;
}

function updateResults(message) {
  const isArchive = state.source === 'archive';
  pressed('curatedTab', !isArchive);
  pressed('archiveTab', isArchive);
  $('resultLabel').textContent = isArchive ? 'Archive results' : 'Reviewed editions';
  $('archiveAttribution').hidden = !(isArchive || state.archiveDetail) || state.archive?.source !== 'pdmx';
  $('archiveKeyFallback').hidden = !isArchive || !state.keyFallback || !!message;
  const query = $('search').value.trim();
  const items = isArchive ? state.archiveList : searchCatalog(catalog, query);
  const count = isArchive ? (query ? state.matches : state.archive?.count) : items.length;
  $('resultCount').textContent = count == null ? '' : count.toLocaleString();
  const root = $('results');
  const focusedId = document.activeElement?.closest('#results button')?.dataset.id;
  root.replaceChildren();
  if (message || !items.length) {
    const empty = message || (isArchive && !query
      ? (state.archive ? 'Search by composer, title, opus, key, or instrument.' : 'No local archive is connected.')
      : 'No scores match your search.');
    root.append(h('li', 'result-empty', empty));
  } else {
    for (const item of items) {
      const selected = isArchive ? item.id === state.archiveDetail?.id : item.id === state.entry?.id && !state.archiveDetail && state.mode === 'library';
      const row = h('li');
      const button = h('button', 'result' + (selected ? ' selected' : ''));
      button.dataset.id = item.id;
      if (selected) button.setAttribute('aria-current', 'true');
      const tile = h('span', 'tile');
      setIcon(tile, isArchive ? 'library' : 'note');
      const copy = h('span', 'result-copy');
      copy.append(h('strong', '', item.title), h('small', '', labelFor(item) || 'Catalog record'));
      button.append(tile, copy);
      button.addEventListener('click', () => {
        document.body.classList.remove('catalog-open');
        if (isArchive) showArchive(item, true);
        else selectScore(item, true);
      });
      row.append(button);
      root.append(row);
      if (focusedId === item.id && !message) button.focus({ preventScroll: true });
    }
  }
  const pages = Math.max(1, Math.ceil(state.matches / 25));
  $('pagination').hidden = !isArchive || !query || pages <= 1;
  $('pageLabel').textContent = state.page + ' / ' + pages.toLocaleString();
  $('previousPage').disabled = state.page <= 1;
  $('nextPage').disabled = state.page >= pages;
}

async function archiveSearch() {
  const token = ++archiveToken;
  const query = $('search').value.trim();
  updateResults(query ? 'Searching the archive…' : undefined);
  try {
    const params = new URLSearchParams({ q: query, page: state.page });
    const response = await getResource('/api/archive?' + params);
    if (!response.ok) throw new Error('Archive unavailable');
    const data = await response.json();
    if (token !== archiveToken || state.source !== 'archive') return;
    Object.assign(state, {
      archive: data.info, archiveList: data.results ?? [], matches: data.matches ?? 0, keyFallback: !!data.keyFallback,
    });
    updateResults(!data.info ? 'No local archive is connected.' : undefined);
  } catch {
    if (token === archiveToken && state.source === 'archive') updateResults('The local archive is unavailable.');
  }
}
function updateSearch() {
  clearTimeout(pendingSearch);
  archiveToken++;
  state.page = 1;
  state.archiveList = [];
  state.matches = 0;
  state.keyFallback = false;
  if (state.source === 'archive') pendingSearch = setTimeout(archiveSearch, 110);
  else updateResults();
}

function currentWork() {
  if (state.mode === 'studio') {
    return { ...(state.studioOrigin ?? studioPlaceholder),
      title: draftTitle(state.sourceAbc) || state.studioDraft?.name || studioPlaceholder.title,
      composer: state.sourceAbc.match(/^C:[ \t]*(.+)$/m)?.[1]?.trim() ?? state.studioOrigin?.composer ?? '',
      collection: studioPlaceholder.collection,
    };
  }
  return state.entry;
}

function setStudioTab(tab) {
  const editor = tab === 'editor' && !state.archiveDetail;
  if (!state.archiveDetail) state.studioTab = tab;
  $('studioEditorTab').disabled = Boolean(state.archiveDetail);
  for (const [id, selected] of [['studioEditorTab', editor], ['studioAboutTab', !editor]]) {
    $(id).classList.toggle('on', selected);
    $(id).setAttribute('aria-selected', String(selected));
    $(id).tabIndex = selected ? 0 : -1;
  }
  $('editorPanel').hidden = !editor;
  $('studioAbout').hidden = editor;
}

function renderStudioSource() {
  const record = state.archiveDetail;
  const draft = state.studioDraft;
  const source = record ? archiveSource(record) : draft?.provenance;
  const body = $('studioSourceFields');
  body.replaceChildren();
  $('studioSourceEmpty').hidden = Boolean(source && Object.keys(source).length);
  for (const [label, value, href] of [
    ['Source', source?.name || source?.archive || ((record || draft?.archive) && 'Local archive'), !source?.name && source?.archiveUrl],
    ['Source URL', source?.url, source?.url],
    ['Source format', source?.format || (record && 'Metadata record')],
    ['Original filename', source?.fileName],
    ['Edition', source?.edition],
    ['Excerpt', source?.scope],
    ['Archive', source?.name && source?.archive, source?.archiveUrl],
    ['Archive record ID', source?.recordId],
    ['License', source?.license],
    ['Studio format', draft?.abc && 'ABC'],
  ]) {
    if (!value) continue;
    const detail = h('dd', '', value);
    const url = sourceUrl(href);
    if (url) {
      const link = h('a', 'edition-link', value);
      link.href = url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      detail.replaceChildren(link);
    }
    body.append(h('dt', '', label), detail);
  }
}

function setMode(mode) {
  state.mode = mode;
  const studio = mode === 'studio';
  const workspace = studio || mode === 'library';
  $('landing').hidden = mode !== 'landing' && mode !== 'search';
  $('collectionsPage').hidden = mode !== 'collections';
  document.body.classList.toggle('discovery', ['landing', 'search', 'collections'].includes(mode));
  $('about').hidden = mode !== 'about';
  $('workspace').hidden = !workspace;
  $('dock').hidden = !workspace;
  $('headerImport').hidden = !workspace;
  document.body.classList.remove('catalog-open');
  for (const link of document.querySelectorAll('.modes [data-page]')) {
    if (link.dataset.page === (mode === 'search' ? 'landing' : mode)) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  $('railTitle').textContent = studio ? 'My library' : 'Score library';
  $('openCatalog').setAttribute('aria-label', studio ? 'Open my library' : 'Open score library');
  $('mobileLibraryLabel').hidden = !studio;
  $('personalLibrary').hidden = !studio;
  $('catalogControls').hidden = studio;
  $('results').hidden = studio;
  if (studio) {
    $('pagination').hidden = true;
    $('archiveAttribution').hidden = true;
  }
  $('studyPanel').hidden = studio;
  $('studioPanel').hidden = !studio;
  if (studio) setStudioTab(state.studioTab);
  $('scoreEdit').hidden = studio;
  $('archiveDetail').hidden = true;
  $('scoreToolbar').hidden = false;
  $('stage').hidden = false;
  document.body.classList.toggle('studio', studio);
  updateBookmark();
}
function mainHeading(work) {
  document.title = work.title + ' · Chorale Online';
  $('readerTrail').textContent = work.collection ?? 'Private archive';
  $('workTitle').textContent = work.title;
  splitMeta($('workMeta'), [work.composer, work.work, work.instrument, work.period]);
  $('nowTitle').textContent = work.title;
  $('nowComposer').textContent = work.composer ?? '';
  const studio = state.mode === 'studio';
  const origin = studio && state.studioOrigin;
  $('readerTrail').hidden = Boolean(origin);
  $('studioScoreLink').hidden = !origin;
  if (origin) $('studioScoreLink').href = siteUrl('library', { score: origin.id });
  $('scoreEdition').replaceChildren(h('span', '', studio ? 'ABC preview' : 'Score excerpt'),
    h('span', '', studio ? 'Browser draft' : work.scope));
  const lineage = studio ? activeStudioLineage() : work;
  const footSource = studio
    ? ([sourceLabel(lineage), lineage?.license].filter(Boolean).join(' · ') || 'Local draft')
    : (work.edition || sourceLabel(work));
  const footRight = studio ? 'Chorale Online' : (work.license || 'Public domain');
  $('paperFoot').replaceChildren(h('span', '', footSource), h('span', '', footRight));
  updateStudioLineage();
}

function context() {
  pressed('annotationsTab', state.tab === 'annotations');
  pressed('editionTab', state.tab === 'edition');
  const node = $('contextBody');
  node.replaceChildren();
  if (state.archiveDetail) {
    node.append(h('p', '', 'Archive entries provide discovery metadata. Open a reviewed edition in the Playable collection to study, play or download it.'));
    return;
  }
  const work = state.entry;
  if (!work) return;
  if (state.tab === 'edition') {
    const info = h('dl');
    for (const [key, value] of [['Edition', work.edition], ['Excerpt', work.scope], ['Status', work.license || 'Public-domain historical edition']]) {
      if (value) info.append(h('dt', '', key), h('dd', '', value));
    }
    appendLineageRows(info, work);
    const link = h('a', 'edition-link', 'View source edition ↗');
    link.href = safeHttpUrl(work.source_url || work.source) || '#';
    link.target = '_blank';
    link.rel = 'noreferrer';
    node.append(info, link);
    return;
  }
  node.append(h('p', 'context-meta', work.annotations.length + ' notes · ' + work.scope));
  for (const note of work.annotations) {
    const button = h('button', 'note-card');
    button.dataset.from = note.from;
    button.dataset.to = note.to;
    const meta = h('span', 'note-type');
    meta.append(h('span', '', note.kind), h('span', '', 'm. ' + (note.from === note.to ? note.from : note.from + '–' + note.to)));
    button.append(meta, h('strong', '', note.label), h('p', '', note.text));
    button.addEventListener('click', () => jumpMeasure(note.from));
    node.append(button);
  }
  markAnnotations(currentMeasure());
}

function renderArchiveDetail(item, inStudio = false) {
  $('scoreToolbar').hidden = true;
  $('stage').hidden = true;
  $('archiveDetail').hidden = false;
  mainHeading({ ...item, collection: inStudio ? 'Studio · Saved archive' : 'Private archive', instrument: item.instruments });
  const root = $('archiveDetail');
  const note = inStudio
    ? 'Saved to your library for discovery. Check the original source and its edition before using the score. Archive records are metadata-only until an ABC or reviewed score is available.'
    : 'This record is available for discovery. Check the original source and its edition before using the score.';
  root.replaceChildren(h('h2', '', 'Archive metadata'), h('p', '', note));
  const details = h('dl');
  for (const [label, value] of [
    ['Title', item.title], ['Movement', item.movement_title], ['Composer', item.composer], ['Arranger', item.arranger],
    ['Opus', item.opus], ['Number', item.work_number], ['Era', item.era], ['Time signatures', item.time_signatures],
    ['Instrumentation', item.instruments], ['Year', item.year], ['Key', item.musical_key],
    ['License conflict', { true: 'Reported', false: 'None reported', unknown: 'Unknown' }[item.license_conflict]],
  ]) {
    if (value) details.append(h('dt', '', label), h('dd', '', value));
  }
  appendLineageRows(details, item);
  root.append(details);
  if (inStudio) {
    const actions = h('div', 'archive-detail-actions');
    const draftButton = h('button', 'button primary', 'New ABC draft');
    setIcon(draftButton, 'plus');
    draftButton.addEventListener('click', () => editDraft(newDraft()));
    const removeButton = h('button', 'button', 'Remove from library');
    removeButton.addEventListener('click', () => {
      removeArchiveRecord(item.id);
      toast('Removed from library.');
      const next = savedDrafts()[0] ?? newDraft();
      openStudio(next, catalog.find((entry) => entry.id === next.score) ?? null);
      writeLocation('studio', next.score || next.updated ? draftRoute(next) : {}, true);
    });
    actions.append(draftButton, removeButton);
    root.append(actions);
  }
}

function showArchive(item, updateUrl = false) {
  clearTimeout(pendingDraft);
  renderToken++;
  resetScore();
  state.archiveDetail = item;
  setMode('library');
  renderArchiveDetail(item, false);
  context();
  updateResults();
  if (updateUrl) writeLocation('library', { archive: item.id });
}

function openStudioArchive(item) {
  clearTimeout(pendingDraft);
  renderToken++;
  resetScore();
  state.studioDraft = null;
  state.studioOrigin = null;
  state.archiveDetail = item;
  setMode('studio');
  $('headerImport').hidden = true;
  $('archiveAttribution').hidden = state.archive?.source !== 'pdmx';
  renderArchiveDetail(item, true);
  renderStudioSource();
  updatePersonalLibrary();
}

function writeLocation(page, params, replace = false) {
  const next = siteUrl(page, params);
  if (next.href === location.href) return;
  locationToken++;
  try { history[replace ? 'replaceState' : 'pushState']({}, '', next); }
  catch { /* Some local previews restrict URL updates. */ }
}

function loadScore(id) {
  if (!scoreCache.has(id)) {
    const request = getResource('/scores/' + encodeURIComponent(id) + '.abc').then((response) => {
      if (!response.ok) throw scoreRequestError(response, 'The score could not be loaded.');
      return response.text();
    }).catch((error) => {
      scoreCache.delete(id);
      throw error;
    });
    scoreCache.set(id, request);
  }
  return scoreCache.get(id);
}

async function selectScore(work, updateUrl = false) {
  if (!work) return;
  clearTimeout(pendingDraft);
  const token = ++renderToken;
  resetScore();
  state.entry = work;
  state.archiveDetail = null;
  setMode('library');
  setView('sheet');
  mainHeading(work);
  context();
  updateResults();
  if (updateUrl) writeLocation('library', { score: work.id });
  notation.replaceChildren(h('p', '', 'Loading notation…'));
  try {
    const abc = await loadScore(work.id);
    if (token === renderToken) drawScore(abc);
  } catch (error) {
    if (token === renderToken) notation.replaceChildren(h('p', '', error.message));
  }
}
function openStudio(draft, origin = null, record = findArchiveRecord(draft.archive)) {
  renderToken++;
  clearTimeout(pendingDraft);
  const inferred = origin ? editionSource(origin)
    : draft.archive ? archiveSource(record ?? { id: draft.archive }, null, true) : {};
  const missing = Object.entries(inferred).filter(([key]) => !draft.provenance?.[key]);
  if (missing.length) {
    draft.provenance = { ...draft.provenance, ...Object.fromEntries(missing) };
    if (draft.updated) saveDraft(draft);
  }
  state.studioDraft = draft;
  state.studioOrigin = origin;
  $('abcEditor').value = draft.abc;
  $('draftStorageStatus').hidden = true;
  state.archiveDetail = null;
  setMode('studio');
  setView('sheet');
  updatePersonalLibrary();
  renderStudioSource();
  drawDraft();
}

function editDraft(draft, origin) {
  openStudio(draft, origin);
  setStudioTab('editor');
  const saved = storeDraft(false);
  writeLocation('studio', saved || origin ? draftRoute(draft) : {});
  $('abcEditor').focus({ preventScroll: true });
}

function resetScore() {
  playToken++;
  if (player) player.load({ notes: [], duration: 0 });
  state.sourceAbc = '';
  state.position = 0;
  state.timeline = null;
  state.currentEvent = -1;
  state.currentMeasure = -1;
  state.activeNotes = [];
  waterfall = null;
  updateTransport();
}
function drawScore(raw) {
  resetScore();
  state.sourceAbc = raw;
  const headers = raw.trimStart().match(/^X:/gm) ?? [];
  if (!raw.trim()) {
    notation.replaceChildren(h('p', '', 'Paste or open an ABC score to see its notation here.'));
    return false;
  }
  if (raw.length > 250_000 || headers.length !== 1 || !/^K:/m.test(raw)) {
    notation.replaceChildren(h('p', '', 'Use one ABC tune with X: and K: headers (up to 250,000 characters).'));
    return false;
  }
  // Preserve original headers for file export while excluding study notes from engraving.
  const display = raw.trimStart().replace(/^[NO]:[^\n]*\n/gm, '');
  const [tune] = window.ABCJS.renderAbc(notation, display, {
    add_classes: true, oneSvgPerLine: true, responsive: 'resize',
    staffwidth: 690, foregroundColor: '#1e1d1a',
    paddingtop: 0, paddingbottom: 4, paddingleft: 2, paddingright: 3,
    clickListener(element) {
      const timing = state.timeline?.events.find((event) => event.startChar === element.startChar
        || event.startCharArray?.includes(element.startChar));
      if (timing) seekTo(timing.time);
    },
  });
  if (!tune) return false;
  const timeline = scoreTimeline(tune);
  if (!timeline.notes.length || !Number.isFinite(timeline.duration) || timeline.duration <= 0) {
    notation.replaceChildren(h('p', '', 'Add pitched notes to preview and play the score.'));
    return false;
  }
  state.timeline = timeline;
  player?.load(timeline);
  waterfall = new WaterfallCanvasRenderer(timeline.notes);
  updateTransport();
  updateFrame();
  return true;
}
function drawDraft() {
  const node = $('editorStatus');
  let valid = false;
  try {
    valid = drawScore($('abcEditor').value);
    node.textContent = valid ? 'Preview updated' : ($('abcEditor').value.trim() ? 'Check the ABC headers and notes.' : 'Draft stays in this tab.');
  } catch {
    resetScore();
    notation.replaceChildren(h('p', '', 'Unable to read this ABC draft.'));
    node.textContent = 'Unable to read this ABC draft.';
  }
  node.classList.toggle('error', !valid && Boolean($('abcEditor').value.trim()));
  mainHeading(currentWork());
  $('convertXml').disabled = !valid;
}
function setView(view) {
  state.view = view;
  pressed('sheetView', view === 'sheet');
  pressed('pianoView', view === 'piano');
  $('paper').hidden = view !== 'sheet';
  $('pianoStage').hidden = view !== 'piano';
  updateFrame();
}
function currentMeasure() {
  if (!state.timeline) return 0;
  const index = lastIndexAt(state.timeline.events, state.position + .001, (item) => item.time);
  return (state.timeline.events[index]?.measureNumber ?? 0) + 1;
}
function markAnnotations(measure) {
  document.querySelectorAll('.note-card').forEach((button) => {
    const active = measure >= Number(button.dataset.from) && measure <= Number(button.dataset.to);
    button.classList.toggle('active', active);
    if (active) button.setAttribute('aria-current', 'true');
    else button.removeAttribute('aria-current');
  });
}
function jumpMeasure(measure) {
  const entry = state.timeline?.measures.find((event) => event.measureNumber + 1 === measure)
    ?? state.timeline?.events.find((event) => event.measureNumber + 1 === measure);
  if (entry) seekTo(entry.time);
}
function paintScore(event, measure) {
  notation.querySelectorAll('.score-cursor,.measure-selected').forEach((node) => node.remove());
  for (const node of state.activeNotes) node.classList?.remove('score-active');
  state.activeNotes = event?.elements?.flat().filter(Boolean) ?? [];
  const start = state.timeline?.measures.find((item) => item.measureNumber + 1 === measure && item.line === event?.line);
  const end = state.timeline?.events.find((item) => item.measureNumber + 1 > measure && item.line === event?.line && item.time > state.position);
  const svg = state.activeNotes.find((node) => node.ownerSVGElement)?.ownerSVGElement;
  if (!svg || event?.left == null) return;
  const top = event.top ?? 20;
  const height = event.height ?? 54;
  if (start?.left != null) {
    const overlay = document.createElementNS(svg.namespaceURI, 'rect');
    overlay.setAttribute('class', 'measure-selected');
    overlay.setAttribute('x', Math.max(0, start.left - 7));
    overlay.setAttribute('y', Math.max(0, top - 5));
    const edge = (svg.viewBox.baseVal.width || 690) - 4;
    overlay.setAttribute('width', Math.max(8, (end?.left ?? edge) - start.left));
    overlay.setAttribute('height', height + 10);
    overlay.setAttribute('rx', 3);
    svg.prepend(overlay);
  }
  if (player?.running) {
    for (const node of state.activeNotes) node.classList?.add('score-active');
    const line = document.createElementNS(svg.namespaceURI, 'line');
    line.setAttribute('class', 'score-cursor');
    for (const [key, value] of Object.entries({ x1: event.left - 4, x2: event.left - 4, y1: top - 4, y2: top + height + 3 })) {
      line.setAttribute(key, value);
    }
    svg.append(line);
  }
}
function updateTransport() {
  const active = !!state.timeline;
  for (const id of ['play','seek','restart','speed','mute','scoreDownload','scoreVideo','pianoView','scoreEdit','headerImport']) {
    $(id).disabled = !active;
  }
  $('seek').max = state.timeline?.duration || 1;
  $('duration').textContent = timeLabel(state.timeline?.duration);
  const playing = !!player?.running;
  $('play').setAttribute('aria-label', playing ? 'Pause' : 'Play');
  setIcon($('play'), playing ? 'pause' : 'play');
}
function updateFrame() {
  if (state.timeline && player) state.position = player.time;
  $('elapsed').textContent = timeLabel(state.position);
  $('seek').value = state.position;
  if (!state.timeline) return;
  const eventIndex = lastIndexAt(state.timeline.events, state.position + .001, (event) => event.time);
  const measure = currentMeasure();
  if (measure !== state.currentMeasure) {
    state.currentMeasure = measure;
    markAnnotations(measure);
  }
  if (eventIndex !== state.currentEvent || state.wasPlaying !== !!player?.running) {
    paintScore(state.timeline.events[eventIndex], measure);
    state.currentEvent = eventIndex;
    state.wasPlaying = !!player?.running;
  }
  if (state.view === 'piano' && waterfall) {
    const canvas = $('pianoCanvas');
    waterfall.render(canvas.getContext('2d'), state.position, {
      x: 10, y: 8, width: canvas.width - 20, height: canvas.height - 16,
    }, 'dark');
  }
}
function seekTo(time) {
  state.position = Math.max(0, Math.min(time, state.timeline?.duration ?? 0));
  player?.seek(state.position);
  updateTransport();
  updateFrame();
}
function audioContext() {
  const Context = window.AudioContext ?? window.webkitAudioContext;
  if (!Context) throw new Error('Audio is unavailable in this browser.');
  return audio ??= new Context();
}
async function togglePlayback() {
  if (!state.timeline) return;
  if (player?.running) {
    playToken++;
    player.pause();
    updateTransport();
    updateFrame();
    return;
  }
  const token = ++playToken;
  try {
    if (!player) {
      player = new Player(audioContext());
      player.load(state.timeline);
      player.seek(state.position);
      player.setRate(state.rate);
      player.mute(state.muted);
    }
    await player.prepare();
    if (token !== playToken) return;
    player.start();
    updateTransport();
    updateFrame();
  } catch (error) { toast(error.message); }
}
let lastRunning = false;
function frame() {
  const running = !!player?.running;
  if (running || lastRunning) {
    if (running !== lastRunning) updateTransport();
    updateFrame();
  }
  lastRunning = running;
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

function saveFile(body, type, extension, title = currentWork()?.title || 'score') {
  const filename = title.replace(/[^\p{L}\p{N}-]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'score';
  const blob = body instanceof Blob ? body : new Blob([body], { type });
  const url = URL.createObjectURL(blob);
  const link = h('a');
  link.href = url;
  link.download = filename + '.' + extension;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
function flushDraft() {
  if (state.mode !== 'studio' || state.sourceAbc === $('abcEditor').value) return;
  clearTimeout(pendingDraft);
  drawDraft();
}
function scoreRequestError(response, fallback) {
  if (response.status !== 429) return new Error(fallback);
  const seconds = Number(response.headers.get('Retry-After'));
  return new Error(seconds > 0 ? `Score request limit reached. Try again in ${seconds} seconds.` : 'Score request limit reached. Try again shortly.');
}
async function download(format, status) {
  flushDraft();
  status.classList.remove('error');
  try {
    if (!state.timeline) throw new Error('Open a playable score or complete the ABC draft first.');
    const work = currentWork();
    const extension = format === 'abc' ? 'abc' : 'musicxml';
    if (downloadApi && state.mode === 'library') {
      const response = await getResource(`/api/download/${encodeURIComponent(work.id)}.${extension}`);
      if (!response.ok) throw scoreRequestError(response, 'The score could not be downloaded.');
      saveFile(await response.blob(), null, extension, work.title);
    } else if (format === 'abc') {
      saveFile(state.sourceAbc, 'text/plain;charset=utf-8', extension);
    } else {
      const provenance = state.mode === 'studio' ? state.studioOrigin : state.entry;
      saveFile(exportMusicXml(state.sourceAbc, work?.title, provenance), 'application/vnd.recordare.musicxml+xml', extension);
    }
    status.textContent = format === 'abc' ? 'ABC file downloaded.' : 'MusicXML file downloaded.';
  } catch (error) {
    status.textContent = error.message;
    status.classList.add('error');
  }
}
function showImport() {
  flushDraft();
  $('downloadStatus').textContent = '';
  $('importDialog').showModal();
}
function showVideo() {
  flushDraft();
  if (!state.timeline) return;
  $('videoView').value = state.view;
  $('videoStatus').textContent = recordingType() ? '' : 'WebM recording is unavailable in this browser.';
  $('videoStatus').classList.remove('error');
  $('videoProgress').hidden = true;
  $('exportVideo').disabled = !recordingType();
  $('videoDialog').showModal();
}
async function startVideo() {
  if (recording || !state.timeline) return;
  const options = {
    timeline: state.timeline, rate: state.rate, score: currentWork(), notation, view: $('videoView').value,
  };
  const controller = new AbortController();
  recording = controller;
  playToken++;
  player?.pause();
  updateTransport();
  const progress = $('videoProgress');
  const status = $('videoStatus');
  progress.value = 0;
  progress.hidden = false;
  status.textContent = 'Preparing video…';
  status.classList.remove('error');
  $('exportVideo').disabled = true;
  $('cancelVideo').hidden = false;
  $('videoView').disabled = true;
  let percent = -1;
  try {
    const blob = await recordVideo({
      ...options, audio: audioContext(), signal: controller.signal,
      onProgress(fraction) {
        const whole = Math.floor(fraction * 100);
        if (whole === percent) return;
        percent = whole;
        progress.value = fraction;
        status.textContent = 'Recording · ' + whole + '%';
      },
    });
    saveFile(blob, 'video/webm', 'webm');
    status.textContent = 'Video downloaded.';
    progress.value = 1;
  } catch (error) {
    status.textContent = controller.signal.aborted ? 'Recording canceled.' : error.message;
    status.classList.toggle('error', !controller.signal.aborted);
    progress.hidden = true;
  } finally {
    recording = null;
    $('exportVideo').disabled = false;
    $('cancelVideo').hidden = true;
    $('videoView').disabled = false;
  }
}

$('search').addEventListener('input', updateSearch);
$('curatedTab').addEventListener('click', () => { state.source = 'curated'; updateSearch(); });
$('archiveTab').addEventListener('click', () => {
  state.source = 'archive';
  clearTimeout(pendingSearch);
  state.page = 1;
  state.archiveList = [];
  state.matches = 0;
  archiveSearch();
});
$('previousPage').addEventListener('click', () => { state.page--; archiveSearch(); });
$('nextPage').addEventListener('click', () => { state.page++; archiveSearch(); });
$('bookmarkScore').addEventListener('click', () => {
  const { id } = state.entry;
  const shouldSave = !bookmarkedScores().includes(id);
  if (!setBookmarked(id, shouldSave)) toast('Browser storage is unavailable.');
  updateBookmark();
});
$('scoreEdit').addEventListener('click', () => {
  const origin = state.entry;
  if (!origin || !state.sourceAbc) return;
  const draft = findDraft(`score-${origin.id}`) ?? { ...newDraft({ score: origin.id }), abc: state.sourceAbc };
  editDraft(draft, origin);
});
$('sheetView').addEventListener('click', () => setView('sheet'));
$('pianoView').addEventListener('click', () => setView('piano'));
$('annotationsTab').addEventListener('click', () => { state.tab = 'annotations'; context(); });
$('editionTab').addEventListener('click', () => { state.tab = 'edition'; context(); });
$('studioEditorTab').addEventListener('click', () => { setStudioTab('editor'); });
$('studioAboutTab').addEventListener('click', () => { renderStudioSource(); setStudioTab('about'); });
$('studioTabs').addEventListener('keydown', (event) => {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key) || state.archiveDetail) return;
  event.preventDefault();
  const editor = event.key === 'Home' || (event.key !== 'End' && event.target.id === 'studioAboutTab');
  renderStudioSource();
  setStudioTab(editor ? 'editor' : 'about');
  $(editor ? 'studioEditorTab' : 'studioAboutTab').focus();
});
$('play').addEventListener('click', togglePlayback);
$('restart').addEventListener('click', () => seekTo(0));
$('seek').addEventListener('input', () => seekTo(Number($('seek').value)));
$('speed').addEventListener('change', () => {
  state.rate = Number($('speed').value);
  player?.setRate(state.rate);
  updateFrame();
});
$('mute').addEventListener('click', () => {
  state.muted = !state.muted;
  player?.mute(state.muted);
  $('mute').setAttribute('aria-label', state.muted ? 'Unmute' : 'Mute');
  $('mute').setAttribute('aria-pressed', String(state.muted));
  setIcon($('mute'), state.muted ? 'muted' : 'volume');
});
$('abcEditor').addEventListener('input', (event) => {
  const draft = state.studioDraft;
  if (event.inputType === 'insertFromPaste' && !draft.provenance && !draft.abc.trim() && $('abcEditor').value.trim()) {
    draft.provenance = notationSource($('abcEditor').value);
  }
  storeDraft();
  clearTimeout(pendingDraft);
  pendingDraft = setTimeout(drawDraft, 230);
});
$('newDraft').addEventListener('click', () => editDraft(newDraft()));
$('openAbc').addEventListener('click', () => $('abcFile').click());
$('abcFile').addEventListener('change', async () => {
  const file = $('abcFile').files[0];
  $('abcFile').value = '';
  if (!file) return;
  if (file.size > 320_000) { toast('Choose a smaller ABC file.'); return; }
  const token = locationToken;
  try {
    const abc = await file.text();
    if (token !== locationToken || state.mode !== 'studio') return;
    const name = file.name.replace(/\.(abc|txt)$/i, '');
    editDraft({ ...newDraft({ name }), abc: abc.trimStart(), provenance: notationSource(abc, file.name) });
  } catch { toast('The ABC file could not be read.'); }
});
$('convertXml').addEventListener('click', () => download('xml', $('editorStatus')));
$('headerImport').addEventListener('click', showImport);
$('scoreDownload').addEventListener('click', showImport);
$('downloadXml').addEventListener('click', () => download('xml', $('downloadStatus')));
$('downloadAbc').addEventListener('click', () => download('abc', $('downloadStatus')));
$('scoreVideo').addEventListener('click', showVideo);
$('exportVideo').addEventListener('click', startVideo);
$('cancelVideo').addEventListener('click', () => recording?.abort());
$('closeVideo').addEventListener('click', () => {
  recording?.abort();
  $('videoDialog').close();
});
$('videoDialog').addEventListener('cancel', () => recording?.abort());
document.querySelectorAll('[data-close]').forEach((node) => {
  node.addEventListener('click', () => $(node.dataset.close).close());
});
function focusLibrary() {
  if (state.mode === 'studio') {
    const first = $('personalLibrary').querySelector('a');
    (first ?? $('closeCatalog')).focus();
  } else $('search').focus();
}
$('openCatalog').addEventListener('click', () => {
  document.body.classList.toggle('catalog-open');
  if (document.body.classList.contains('catalog-open')) focusLibrary();
});
$('closeCatalog').addEventListener('click', () => {
  document.body.classList.remove('catalog-open');
  $('openCatalog').focus();
});
document.addEventListener('keydown', (event) => {
  if (event.ctrlKey || event.metaKey || event.altKey || document.querySelector('dialog[open]')
    || event.target.closest('input,textarea,select') || event.target.isContentEditable) return;
  if (event.key === '/' && !['about', 'collections'].includes(state.mode)) {
    event.preventDefault();
    if (state.mode === 'landing' || state.mode === 'search') $('landingSearch').focus();
    else {
      document.body.classList.add('catalog-open');
      focusLibrary();
    }
  } else if (event.code === 'Space' && state.timeline && !event.target.closest('button,a')) {
    event.preventDefault();
    togglePlayback();
  }
});

function loadCatalog() {
  catalogRequest ??= getResource('/catalog.json').then(async (response) => {
    if (!response.ok) throw new Error('Catalog unavailable');
    downloadApi = response.headers.get('X-Chorale-Download-API') === '1';
    catalog = await response.json();
    getResource('/api/archive').then((archive) => archive.ok ? archive.json() : {}).then((data) => {
      if (data.info || state.archive == null) state.archive = data.info ?? null;
    }).catch(() => {});
  }).catch((error) => {
    catalogRequest = null;
    throw error;
  });
  return catalogRequest;
}

async function openLocation() {
  const token = ++locationToken;
  const url = new URL(location.href);
  const { page, score, draft, archive, collection } = readRoute(url, standalone);
  if (!standalone && page === 'studio' && url.searchParams.get('view') === 'abc') {
    url.pathname = pagePaths.studio;
    url.searchParams.delete('view');
    history.replaceState(history.state, '', url);
  }
  clearTimeout(pendingDraft);
  renderToken++;
  resetScore();
  setMode(page);
  if (page === 'studio') $('studioPanel').hidden = true;
  if (page === 'about') {
    document.title = 'About · Chorale Online';
    return;
  }
  if (['landing', 'search', 'collections'].includes(page)) {
    document.title = { landing: 'Chorale Online', search: 'Search scores · Chorale Online', collections: 'Collections · Chorale Online' }[page];
    showDiscovery(page, page === 'collections' ? collection : url.searchParams);
    return;
  }
  try {
    await loadCatalog();
    if (token !== locationToken) return;
    if (page === 'studio') {
      if (archive) {
        let record = null;
        let message = 'Archive is temporarily unavailable.';
        try {
          const response = await getResource('/api/archive/' + encodeURIComponent(archive));
          if (token !== locationToken) return;
          if (response.ok) {
            const data = await response.json();
            if (token !== locationToken) return;
            if (data.info) state.archive = data.info;
            if (data.result) {
              const previous = findArchiveRecord(data.result.id)?.provenance;
              record = { ...data.result, provenance: { ...previous, ...archiveSource(data.result, data.info) } };
            }
            if (!record) message = 'Archive record not found.';
          } else if (response.status === 404) {
            message = 'Archive record not found.';
          }
        } catch {
          if (token !== locationToken) return;
        }
        if (record) {
          saveArchiveRecord(record);
          const existing = findDraft(`archive-${record.id}`);
          if (existing) {
            openStudio(existing, null, record);
            return;
          }
          let abc = null;
          let convertFailed = false;
          try {
            const abcResponse = await getResource('/api/archive/' + encodeURIComponent(record.id) + '/abc');
            if (token !== locationToken) return;
            if (abcResponse.ok) {
              abc = await abcResponse.text();
              if (token !== locationToken) return;
            } else if (abcResponse.status === 422) {
              convertFailed = true;
            }
          } catch {
            if (token !== locationToken) return;
          }
          if (abc) {
            const archiveDraft = {
              id: `archive-${record.id}`,
              score: null,
              archive: record.id,
              name: record.title,
              abc,
              lineage: {
                source: record.source,
                license: record.license,
                source_url: record.source_url,
                source_ref: record.source_ref,
                source_path: record.source_path,
                license_url: record.license_url,
                attribution: record.attribution,
                imported_at: record.imported_at,
              },
              updated: Date.now(),
              provenance: archiveSource(record, null, true),
            };
            saveDraft(archiveDraft);
            openStudio(archiveDraft, null, record);
            return;
          }
          openStudioArchive(record);
          if (convertFailed) toast('This archive score could not be converted to ABC notation.');
          return;
        }
        const local = findArchiveRecord(archive);
        const existing = findDraft(`archive-${archive}`);
        if (existing) {
          openStudio(existing, null, local);
          return;
        }
        if (local) {
          openStudioArchive(local);
          return;
        }
        openStudio(newDraft());
        writeLocation('studio', {}, true);
        toast(message);
        return;
      }
      const saved = draft ? findDraft(draft) : score ? findDraft(`score-${score}`) : savedDrafts()[0];
      const origin = catalog.find((item) => item.id === (saved?.score ?? score));
      let editionDraft = null;
      if (!saved && origin) {
        editionDraft = {
          ...newDraft({ score: origin.id, name: origin.title }),
          abc: await loadScore(origin.id),
          updated: Date.now(),
          provenance: editionSource(origin),
        };
        if (token !== locationToken) return;
        saveDraft(editionDraft);
      }
      if (score && origin) setBookmarked(origin.id, true);
      openStudio(saved ?? editionDraft ?? newDraft(), origin);
      if (draft && !saved && !editionDraft) {
        $('draftStorageStatus').textContent = 'This draft is available in the browser where it was saved.';
        $('draftStorageStatus').hidden = false;
      }
    } else if (archive) {
      let message = 'Archive is temporarily unavailable.';
      try {
        const response = await getResource('/api/archive/' + encodeURIComponent(archive));
        if (token !== locationToken) return;
        if (response.ok) {
          const data = await response.json();
          if (token !== locationToken) return;
          if (data.info) state.archive = data.info;
          if (data.result) { showArchive(data.result, false); return; }
          message = 'Archive record not found.';
        } else if (response.status === 404) {
          message = 'Archive record not found.';
        }
      } catch {
        if (token !== locationToken) return;
      }
      await selectScore(catalog[0]);
      if (catalog[0]) writeLocation('library', { score: catalog[0].id }, true);
      toast(message);
    } else await selectScore(catalog.find((item) => item.id === score) ?? catalog[0]);
  } catch {
    if (token !== locationToken) return;
    $('readerTrail').textContent = 'Catalog unavailable';
    notation.replaceChildren(h('p', '', 'Reload the page to try again.'));
  }
}
if (standalone) {
  for (const link of document.querySelectorAll('a[data-page]')) link.href = siteUrl(link.dataset.page);
}
window.addEventListener('storage', () => {
  if (state.mode === 'studio') updatePersonalLibrary();
  if (state.mode === 'library') updateBookmark();
});
migrateTabDrafts();
updateTransport();
window.addEventListener('popstate', openLocation);
openLocation();
