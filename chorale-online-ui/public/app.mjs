import {
  Player,
  applyTempoMapToTimeline,
  buildScoreTempoMap,
  lastIndexAt,
  measureNumberAt,
  scoreTimeline,
  timeLabel,
  warpTimelineEvents,
} from './music.mjs';
import { exportMusicXml } from './musicxml.mjs';
import {
  computeScoreMeasureMapping,
  DEFAULT_SCORE_ENGRAVING_OPTIONS,
  extractMusicXml, generateScorePdfHtml, parseMusicXmlForImport,
  printScoreHtml, renderEngravedScore, renderScoreToWav, WaterfallCanvasRenderer,
  updateAbcHeaderMetadata,
} from './vendor/chorale-score.mjs';
import { recordVideo, recordingType } from './video.mjs';
import { getResource } from './preview.mjs';
import { searchCatalog } from './catalog.mjs';
import { initLanding } from './landing.mjs';
import { initStudio } from './studio.mjs';
import { contextPoint, createStudioContextMenu, isContextKey } from './studio-menu.mjs';
import { createPlaybackFollow } from './vendor/chorale-workspace/workspace.mjs';
import {
  createMeasureHighlights, installChunkMeasureHitAreas, installMeasureHitAreas, resolveClickedMeasure,
  resolveMeasureFromClientXY, updateMeasureHitAreaSelection,
} from './score-highlight.mjs';
import { mountProgressiveScore } from './progressive-score.mjs';
import { pagePaths, readRoute, routeUrl } from './routes.mjs';
import { archiveSource, editionSource, notationSource, sourceUrl } from './score-source.mjs';
import {
  bookmarkedScores, bookmarkedScoreTimes, findArchiveRecord, findDraft, mergeLibraryItems, migrateTabDrafts,
  moveLibraryOrder, newDraft, removeArchiveRecord, removeLibraryDraft, saveArchiveRecord, saveDraft,
  saveLibraryOrder, savedArchiveRecords, savedDrafts, savedLibraryOrder, setBookmarked,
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
  sidebar: '<rect x="3.5" y="4" width="17" height="16" rx="2"/><path d="M9 4v16m7-11-3 3 3 3"/>',
  analysis: '<path d="M9 4H6a2 2 0 0 0-2 2v3m11-5h3a2 2 0 0 1 2 2v3M4 15v3a2 2 0 0 0 2 2h3m11-5v3a2 2 0 0 1-2 2h-3m0-5 3 3"/><circle cx="12" cy="12" r="3.5"/>',
  playback: '<path d="M4 7h10m4 0h2M4 12h4m4 0h8M4 17h12"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="17" r="2"/>',
  history: '<path d="M3 12a9 9 0 1 1 2.6 6.4M3 5v7h7m2-4v5l3 2"/>',
  settings: '<circle cx="12" cy="12" r="3.2"/><path d="m10 3-.6 2.5-2 .9L5 5.5l-2 3 1.8 1.9v2.4L3 14.7l2 3 2.4-.8 2 .9L10 21h4l.6-3.2 2-.9 2.4.8 2-3-1.8-1.9v-2.4L21 8.5l-2-3-2.4.9-2-.9L14 3z"/>',
  home: '<path d="m3 11 9-8 9 8M5 10v10h14V10m-9 10v-6h4v6"/>',
  undo: '<path d="m9 5-5 5 5 5m-5-5h10a4 4 0 0 1 0 8h-3"/>',
  redo: '<path d="m15 5 5 5-5 5m5-5H10a4 4 0 0 0 0 8h3"/>',
  stop: '<rect x="5" y="5" width="14" height="14" rx="1.5"/>',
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
  entry: null, studioOrigin: null, studioOriginalAbc: null, studioDraft: null, sourceAbc: '', tune: null, timeline: null, position: 0,
  currentEvent: -1, currentMeasure: -1, activeNotes: [], systems: new Map(), loop: null,
  rate: 1, muted: false, chordsEnabled: false, studioVolume: .8,
};
let audio;
let player;
let waterfall;
let renderHighlights;
let progressiveScore = null;
let progressiveTempoMap = null;
let progressiveWarpedEvents = null;
let progressiveAbcSource = null;

function deriveProgressiveBaseSecPerUnit(timeline) {
  const sequence = timeline?.audio?.sequence ?? timeline?.audio;
  if (sequence?.tracks && timeline?.notes?.length) {
    for (const note of timeline.notes) {
      if (note.durationSeconds <= 0 || typeof note.id !== 'string') continue;
      const [voiceIdx, eventIdx] = note.id.split(':').map(Number);
      const raw = sequence.tracks[voiceIdx]?.[eventIdx];
      if (raw?.cmd === 'note' && Number.isFinite(raw.duration) && raw.duration > 0) {
        return note.durationSeconds / raw.duration;
      }
    }
  }
  const totalUnits = sequence?.totalDuration;
  const totalSeconds = timeline?.duration;
  if (Number.isFinite(totalUnits) && totalUnits > 0 && Number.isFinite(totalSeconds) && totalSeconds > 0) {
    return totalSeconds / totalUnits;
  }
  return 0;
}

function buildProgressiveAudioMeta(abcSource, sequence, baseSecPerUnit, chordsOff) {
  if (!sequence?.tracks || !(baseSecPerUnit > 0)) return null;
  const meterLine = abcSource?.match(/^M:\s*(\S+)/m)?.[1] ?? '4/4';
  let meterFraction = { num: 4, den: 4 };
  if (meterLine === 'C|') meterFraction = { num: 2, den: 2 };
  else if (meterLine === 'C') meterFraction = { num: 4, den: 4 };
  else {
    const match = meterLine.match(/^(\d+)\/(\d+)$/);
    if (match) meterFraction = { num: Number(match[1]), den: Number(match[2]) };
  }
  const barLength = meterFraction.num / meterFraction.den;
  const millisecondsPerMeasure = baseSecPerUnit * barLength * 1000;
  return {
    sequence,
    millisecondsPerMeasure,
    barLength,
    chordsOff,
    meterFraction,
    pickupLength: 0,
    beatsPerMeasure: meterFraction.num,
  };
}
let cleanupSheetClicks;
let hitAreaJustHandled = false;
let hitAreasInstalled = false;
let currentLibraryOrder = [];
let playToken = 0;
let renderToken = 0;
let archiveToken = 0;
let locationToken = 0;
let pendingSearch, pendingDraft, toastTimer, recording;
let fileImportToken = 0;
const maxAbcLength = 300_000;
const engravingOptions = { preserveInlineTempo: true };
const notation = $('notation');
const sheetFollow = createPlaybackFollow($('sheetViewport'), () => state.mode === 'studio' && Boolean(player?.running));
const openContextMenu = createStudioContextMenu($('studioContextMenu'));
const standalone = Boolean(globalThis.choralePreview);
const siteUrl = (page, params) => routeUrl(location.href, page, params, standalone);
const showDiscovery = initLanding(siteUrl, (params) => {
  writeLocation('search', { params });
  openLocation();
});
const studio = initStudio({
  $, h, seekMeasure: jumpMeasure, updateFrame, maxAbcLength, openContextMenu,
  setAbc(source) {
    $('abcEditor').value = source;
    storeDraft();
    clearTimeout(pendingDraft);
    drawDraft();
  },
});
const starterAbc = [
  'X:1', 'T:Untitled score', 'M:4/4', 'L:1/4', 'Q:1/4=120', '%%score { RH LH }',
  'V:RH clef=treble', 'V:LH clef=bass', 'K:C', '[V:RH] z4 |]', '[V:LH] z4 |]', '',
].join('\n');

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
  if (item.source === 'asap-dataset') return 'ASAP Dataset';
  if (item.source === 'dcml-bach-chorales') return 'DCMLab/bach_chorales';
  if (item.source === 'dcml-beethoven-sonatas') return 'DCML Beethoven Sonatas';
  if (item.source === 'dcml-chopin-mazurkas') return 'DCML Chopin Mazurkas';
  if (item.source === 'dcml-debussy-bergamasque') return 'DCML Debussy Suite bergamasque';
  if (item.source === 'openscore-lieder') return 'OpenScore Lieder';
  if (item.source === 'openscore-string-quartets') return 'OpenScore String Quartets';
  if (item.source === 'when-in-rome') return 'When in Rome';
  if (item.source === 'pdmx') return 'PDMX';
  if (item.source === 'openmusic') return 'OpenMusic';
  if (safeHttpUrl(item.source)) {
    try { return new URL(item.source).hostname.replace(/^www\./, ''); } catch { /* fall through */ }
  }
  return item.source || '';
}
function buildStudioSourceInfo() {
  const lineage = activeStudioLineage();
  const prov = state.studioDraft?.provenance ?? {};
  const label = sourceLabel(lineage) || prov.name || prov.archive || (state.studioDraft?.archive ? 'Local archive' : '');
  const url = safeHttpUrl(
    lineage?.source_url
      || (safeHttpUrl(lineage?.source) ? lineage.source : '')
      || prov.url
      || prov.archiveUrl
      || '',
  );
  const license = lineage?.license || prov.license || '';
  const licenseUrl = safeHttpUrl(lineage?.license_url || '');
  const archive = prov.archive && prov.archive !== label ? prov.archive : '';
  const archiveUrl = safeHttpUrl(prov.archiveUrl || '');
  const edition = lineage?.edition || prov.edition || '';
  const scope = lineage?.scope || prov.scope || '';
  const recordId = lineage?.id && !state.studioOrigin ? lineage.id : (prov.recordId || '');
  const fileName = prov.fileName || '';
  return { label, url, license, licenseUrl, archive, archiveUrl, edition, scope, recordId, fileName };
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

function libraryLink(key, title, detail, href, icon, current, actions) {
  const row = h('li', 'score-library-item');
  row.dataset.libraryKey = key;
  const link = h('a', 'result' + (current ? ' selected' : ''));
  link.href = href;
  link.draggable = false;
  if (current) link.setAttribute('aria-current', 'page');
  const tile = h('span', 'tile');
  setIcon(tile, icon);
  const copy = h('span', 'result-copy');
  copy.append(h('strong', '', title));
  if (detail) copy.append(h('small', '', detail));
  link.append(tile, copy);
  row.append(link);
  link.addEventListener('click', (event) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const nextUrl = new URL(href, location.href);
    if (nextUrl.origin !== location.origin) return;
    event.preventDefault();
    if (nextUrl.href === location.href) return;
    try { history.pushState({}, '', nextUrl); }
    catch { /* Some local previews restrict URL updates. */ }
    openLocation();
  });
  function openFileMenu(event) {
    event.preventDefault();
    openContextMenu({
      ...contextPoint(event, link), from: link, title,
      actions: [{ label: 'Open', run: () => link.click() }, ...actions],
    });
  }
  link.addEventListener('contextmenu', openFileMenu);
  link.addEventListener('keydown', (event) => {
    if (isContextKey(event)) { openFileMenu(event); return; }
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if ($('studioFileSearch').value.trim()) return;
    const index = currentLibraryOrder.indexOf(key);
    const nextIndex = event.key === 'ArrowUp' ? index - 1 : index + 1;
    if (index === -1 || nextIndex < 0 || nextIndex >= currentLibraryOrder.length) return;
    event.preventDefault();
    const targetKey = currentLibraryOrder[nextIndex];
    const placement = event.key === 'ArrowUp' ? 'before' : 'after';
    if (saveLibraryOrder(moveLibraryOrder(currentLibraryOrder, key, targetKey, placement))) {
      updatePersonalLibrary();
      $('scoreLibraryList').querySelector(`[data-library-key="${CSS.escape(key)}"] a`)?.focus({ preventScroll: true });
    } else {
      toast('Browser storage is unavailable.');
    }
  });
  return row;
}

function attachLibraryDrag(list) {
  let dragState = null;

  function clearDropIndicators() {
    list.querySelectorAll('.drop-before, .drop-after').forEach((el) => el.classList.remove('drop-before', 'drop-after'));
  }

  function finishDrag(commit) {
    if (!dragState) return;
    const { sourceKey, sourceRow, targetKey, placement, suppressClick, moved } = dragState;
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onCancel);
    window.removeEventListener('blur', onCancel);
    window.removeEventListener('keydown', onEscape);
    sourceRow.classList.remove('is-dragging');
    document.body.classList.remove('is-reordering-scores');
    clearDropIndicators();
    dragState = null;
    if (moved) {
      const link = sourceRow.querySelector('a');
      link?.addEventListener('click', suppressClick, { capture: true, once: true });
      setTimeout(() => link?.removeEventListener('click', suppressClick, { capture: true }), 0);
    }
    if (commit && moved && targetKey && targetKey !== sourceKey) {
      if (saveLibraryOrder(moveLibraryOrder(currentLibraryOrder, sourceKey, targetKey, placement))) {
        updatePersonalLibrary();
      } else {
        toast('Browser storage is unavailable.');
      }
    }
  }

  function onMove(event) {
    if (!dragState || event.pointerId !== dragState.pointerId) return;
    if (!dragState.moved) {
      if (Math.hypot(event.clientX - dragState.startX, event.clientY - dragState.startY) < 5) return;
      dragState.moved = true;
      dragState.sourceRow.classList.add('is-dragging');
      document.body.classList.add('is-reordering-scores');
    }
    clearDropIndicators();
    const hit = document.elementFromPoint(event.clientX, event.clientY)?.closest('.score-library-item');
    if (!hit || hit === dragState.sourceRow || !list.contains(hit)) {
      dragState.targetKey = null;
      return;
    }
    const rect = hit.getBoundingClientRect();
    const placement = event.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
    hit.classList.add(placement === 'before' ? 'drop-before' : 'drop-after');
    dragState.targetKey = hit.dataset.libraryKey;
    dragState.placement = placement;
  }

  function onUp(event) {
    if (!dragState || event.pointerId !== dragState.pointerId) return;
    finishDrag(true);
  }

  function onCancel(event) {
    if (!dragState || (event?.pointerId !== undefined && event.pointerId !== dragState.pointerId)) return;
    finishDrag(false);
  }

  function onEscape(event) {
    if (event.key === 'Escape') finishDrag(false);
  }

  list.addEventListener('pointerdown', (event) => {
    if (dragState) finishDrag(false);
    if (event.button !== 0 || $('studioFileSearch').value.trim()) return;
    const row = event.target.closest('.score-library-item');
    if (!row || !list.contains(row) || currentLibraryOrder.length < 2) return;
    dragState = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      sourceKey: row.dataset.libraryKey,
      sourceRow: row,
      targetKey: null,
      placement: 'before',
      moved: false,
      suppressClick(clickEvent) {
        clickEvent.preventDefault();
        clickEvent.stopPropagation();
      },
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    window.addEventListener('blur', onCancel);
    window.addEventListener('keydown', onEscape);
  });
}

attachLibraryDrag($('scoreLibraryList'));
const emptyLibraryMessage = 'Import, edit, or bookmark a score to see it here.';
const studioDeleteDialog = $('studioDeleteDialog');

function confirmDraftRemoval(item, title) {
  if (studioDeleteDialog.open) return;
  $('scoreLibraryList').querySelector(`[data-library-key="${CSS.escape(item.key)}"] a`)?.focus({ preventScroll: true });
  $('studioDeleteDescription').textContent = `The saved draft “${title}” will be deleted from this browser.`;
  studioDeleteDialog.returnValue = '';
  studioDeleteDialog.addEventListener('close', () => {
    if (studioDeleteDialog.returnValue === 'delete') removeLibraryItem(item);
  }, { once: true });
  studioDeleteDialog.showModal();
}

function removeLibraryItem({ key, kind, data }) {
  const { id } = data;
  let removed;
  if (kind === 'draft') {
    removed = removeLibraryDraft(id);
  } else if (kind === 'archive') {
    removed = removeArchiveRecord(id);
  } else {
    removed = setBookmarked(id, false);
  }
  if (!removed) {
    toast('Browser storage is unavailable.');
    return;
  }

  const route = readRoute(new URL(location.href), standalone);
  const openDraft = kind === 'draft' && (state.studioDraft?.id === id || route.draft === id
    || (data.score && route.score === data.score) || (data.archive && route.archive === data.archive));
  const openArchive = kind === 'archive' && (state.archiveDetail?.id === id || route.archive === id);
  const openingBookmark = kind === 'bookmark' && route.score === id;
  if (openDraft || openArchive || openingBookmark) {
    writeLocation('studio', {}, true);
    openStudio(newDraft());
    $('studioFileSearch').focus({ preventScroll: true });
  } else {
    const list = $('scoreLibraryList');
    const row = list.querySelector(`[data-library-key="${CSS.escape(key)}"]`);
    const next = row?.nextElementSibling ?? row?.previousElementSibling;
    row?.remove();
    currentLibraryOrder = currentLibraryOrder.filter((itemKey) => itemKey !== key);
    if (!list.children.length) list.append(h('li', 'result-empty', emptyLibraryMessage));
    studio.filterFiles();
    const target = next && !next.hidden ? next.querySelector('a') : null;
    (target ?? $('studioFileSearch')).focus({ preventScroll: true });
  }
  toast('Removed from library.');
}

function updatePersonalLibrary() {
  const bookmarkTimes = bookmarkedScoreTimes();
  const bookmarks = catalog.filter((score) => bookmarkTimes.has(score.id));
  const archives = savedArchiveRecords();
  const merged = mergeLibraryItems({
    drafts: savedDrafts(),
    bookmarks,
    archives,
    bookmarkTimes,
    order: savedLibraryOrder(),
  });
  currentLibraryOrder = merged.map((item) => item.key);
  const rows = merged.map((item) => {
    if (item.kind === 'draft') {
      const draft = item.data;
      const title = draftTitle(draft.abc) || draft.name || 'Untitled draft';
      const detail = draft.score ? 'Catalog score' : draft.archive ? 'Archive score' : 'ABC draft';
      const actions = [
        { label: 'Duplicate', run: () => {
          const latest = findDraft(draft.id) ?? draft;
          const name = title + ' copy';
          const abc = latest.abc.trim() ? updateAbcHeaderMetadata(latest.abc, { title: name }) : latest.abc;
          editDraft({ ...newDraft({ name }), abc });
        } },
        { label: 'Download ABC', run: () => {
          const latest = findDraft(draft.id) ?? draft;
          saveFile(latest.abc, 'text/plain;charset=utf-8', 'abc', title);
        } },
      ];
      if (draft.score && bookmarkTimes.has(draft.score)) {
        actions.push({ label: 'Remove bookmark', run: () => {
          if (setBookmarked(draft.score, false)) updatePersonalLibrary();
          else toast('Browser storage is unavailable.');
        } });
      }
      actions.push({ label: 'Remove from library', run: () => confirmDraftRemoval(item, title) });
      return libraryLink(item.key, title, detail, siteUrl('studio', draftRoute(draft)), 'code',
        !state.archiveDetail && draft.id === state.studioDraft?.id, actions);
    }
    if (item.kind === 'bookmark') {
      const score = item.data;
      return libraryLink(item.key, score.title, labelFor(score) || 'Bookmarked score',
        siteUrl('studio', { score: score.id }), 'bookmark',
        state.mode === 'studio' && !state.archiveDetail && state.studioOrigin?.id === score.id,
        [{ label: 'Remove bookmark', run: () => removeLibraryItem(item) }]);
    }
    const record = item.data;
    return libraryLink(item.key, record.title, labelFor(record) || 'Saved archive',
      siteUrl('studio', { archive: record.id }), 'library',
      state.mode === 'studio' && (state.archiveDetail?.id === record.id || state.studioDraft?.archive === record.id),
      [{ label: 'Remove from library', run: () => removeLibraryItem(item) }]);
  });
  if (!rows.length) rows.push(h('li', 'result-empty', emptyLibraryMessage));
  $('scoreLibraryList').replaceChildren(...rows);
  studio.filterFiles();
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
  if (!$('studioEditorTab') || !$('studioAboutTab') || !$('studioAbout')) return;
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
  const body = $('studioSourceFields');
  if (!body) return;
  const record = state.archiveDetail;
  const draft = state.studioDraft;
  const source = record ? archiveSource(record) : draft?.provenance;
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
  const isStudio = mode === 'studio';
  const workspace = isStudio || mode === 'library';
  $('landing').hidden = mode !== 'landing' && mode !== 'search';
  $('collectionsPage').hidden = mode !== 'collections';
  document.body.classList.toggle('discovery', ['landing', 'search', 'collections'].includes(mode));
  $('about').hidden = mode !== 'about';
  $('workspace').hidden = !workspace;
  $('dock').hidden = !workspace;
  $('headerImport').hidden = mode !== 'library';
  document.body.classList.remove('catalog-open');
  for (const link of document.querySelectorAll('.modes [data-page]')) {
    if (link.dataset.page === (mode === 'search' ? 'landing' : mode)) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  $('railTitle').textContent = 'Score library';
  $('openCatalog').setAttribute('aria-label', 'Open score library');
  $('personalLibrary').hidden = !isStudio;
  $('catalogControls').hidden = isStudio;
  $('results').hidden = isStudio;
  if (isStudio) {
    $('pagination').hidden = true;
    $('archiveAttribution').hidden = true;
  }
  $('studyPanel').hidden = isStudio;
  $('scoreEdit').hidden = isStudio;
  $('archiveDetail').hidden = true;
  $('scoreToolbar').hidden = false;
  $('stage').hidden = false;
  document.body.classList.toggle('studio', isStudio);
  $('rightSidebar').hidden = isStudio;
  $('restart').setAttribute('aria-label', isStudio ? 'Stop' : 'Start over');
  setIcon($('restart'), isStudio ? 'stop' : 'restart');
  player?.setVolume(isStudio ? state.studioVolume : 1);
  studio.activate(isStudio);
  studio.selectArchive(isStudio && Boolean(state.archiveDetail));
  if (!isStudio) {
    $('editorPanel').hidden = true;
    $('sheetPane').style.order = '';
    $('waterfallPane').style.order = '';
  }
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
  renderNotes(node, work.annotations);
  markAnnotations(currentMeasure());
}

function renderNotes(node, notes) {
  for (const note of notes) {
    const button = h('button', 'note-card');
    button.dataset.from = note.from;
    button.dataset.to = note.to;
    const meta = h('span', 'note-type');
    meta.append(h('span', '', note.kind), h('span', '', 'm. ' + (note.from === note.to ? note.from : note.from + '–' + note.to)));
    button.append(meta, h('strong', '', note.label), h('p', '', note.text));
    button.addEventListener('click', () => jumpMeasure(note.from));
    node.append(button);
  }
}

function syncStudioNotes() {
  const margin = $('studioAnnotations');
  const notes = state.sourceAbc === state.studioOriginalAbc ? state.studioOrigin?.annotations ?? [] : [];
  margin.replaceChildren();
  margin.hidden = !notes.length;
  if (!notes.length) return;
  renderNotes(margin, notes);
  markAnnotations(player?.running || state.position > 0 ? currentMeasure() : 0);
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
    removeButton.addEventListener('click', () => removeLibraryItem({ key: `archive:${item.id}`, kind: 'archive', data: item }));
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
  state.studioOriginalAbc = null;
  state.archiveDetail = item;
  setMode('studio');
  $('headerImport').hidden = true;
  $('archiveAttribution').hidden = state.archive?.source !== 'pdmx';
  studio.setScore({ title: item.title, source: '', sourceInfo: buildStudioSourceInfo() });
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
function openStudio(draft, origin = null, record = findArchiveRecord(draft.archive), trackDraft = true) {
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
  state.studioOriginalAbc = null;
  $('abcEditor').value = draft.abc;
  $('draftStorageStatus').hidden = true;
  state.archiveDetail = null;
  setMode('studio');
  setView('sheet');
  if (trackDraft) studio.openDraft(draft);
  if (origin) loadScore(origin.id).then((source) => {
    if (state.mode !== 'studio' || state.studioDraft !== draft) return;
    state.studioOriginalAbc = source;
    syncStudioNotes();
  }).catch(() => {});
  updatePersonalLibrary();
  renderStudioSource();
  return drawDraft();
}

function editDraft(draft, origin, { requirePlayable = false } = {}) {
  const previousDraft = state.studioDraft;
  const previousOrigin = state.studioOrigin;
  const previousArchive = state.archiveDetail;
  if (!openStudio(draft, origin, findArchiveRecord(draft.archive), false) && requirePlayable) {
    if (previousArchive) openStudioArchive(previousArchive);
    else openStudio(previousDraft ?? newDraft(), previousOrigin);
    throw new Error('Could not engrave the converted score.');
  }
  studio.openDraft(draft);
  const saved = storeDraft(false);
  writeLocation('studio', saved || origin ? draftRoute(draft) : {});
}

function resetScore() {
  playToken++;
  if (player) player.load({ notes: [], duration: 0 });
  progressiveScore?.disconnect();
  progressiveScore = null;
  progressiveTempoMap = null;
  progressiveWarpedEvents = null;
  progressiveAbcSource = null;
  cleanupSheetClicks?.();
  cleanupSheetClicks = undefined;
  hitAreaJustHandled = false;
  hitAreasInstalled = false;
  state.sourceAbc = '';
  state.tune = null;
  state.position = 0;
  state.timeline = null;
  state.currentEvent = -1;
  state.currentMeasure = -1;
  state.activeNotes = [];
  state.systems.clear();
  renderHighlights = null;
  state.loop = null;
  sheetFollow.reset();
  waterfall = null;
  updateTransport();
  studio.renderPosition(0, 0, 0, 0);
}
function isSingleAbcScore(source) {
  return source.length <= maxAbcLength && source.trimStart().match(/^X:/gm)?.length === 1 && /^K:/m.test(source);
}

function drawScore(raw) {
  resetScore();
  state.sourceAbc = raw;
  if (!raw.trim()) {
    notation.replaceChildren(h('p', '', 'Paste or open an ABC score to see its notation here.'));
    return false;
  }
  if (!isSingleAbcScore(raw)) {
    notation.replaceChildren(h('p', '', 'Use one ABC tune with X: and K: headers (up to 250,000 characters).'));
    return false;
  }
  let measureMapping;
  const resetHitFlag = () => { hitAreaJustHandled = false; };
  const handleFallbackClick = (event) => {
    if (hitAreaJustHandled) return;
    const measure = resolveMeasureFromClientXY(notation, event.clientX, event.clientY);
    if (measure !== null) focusMeasure(measure);
  };
  notation.addEventListener('mousedown', resetHitFlag, true);
  notation.addEventListener('click', resetHitFlag, true);
  notation.addEventListener('click', handleFallbackClick, false);
  cleanupSheetClicks = () => {
    notation.removeEventListener('mousedown', resetHitFlag, true);
    notation.removeEventListener('click', resetHitFlag, true);
    notation.removeEventListener('click', handleFallbackClick, false);
  };
  // Preserve original headers for file export while excluding study notes from engraving.
  const display = raw.trimStart().replace(/^[NO]:[^\n]*\n/gm, '');
  // Studio puts score metadata on the paper above the engraving.
  const studioDisplay = state.mode === 'studio' ? display.replace(/^[TC]:[^\n]*(?:\n|$)/gm, '') : display;
  const clickListener = (element, _tuneNumber, classes, analysis) => {
    if (hitAreaJustHandled) return;
    const timing = state.timeline?.events.find((event) => event.startChar === element?.startChar
      || event.startCharArray?.includes(element?.startChar));
    if (timing) {
      const playbackMeasure = (timing.measureNumber ?? 0) + 1;
      const measure = resolveClickedMeasure(element, classes, analysis, measureMapping);
      seekTo(timing.time);
      if (state.mode === 'studio') {
        const offset = measureMapping?.firstMeasureNumber ?? 1;
        const displayMeasure = measure ?? playbackMeasure - 1 + offset;
        studio.selectMeasure(displayMeasure - offset + 1, state.loop?.measure === playbackMeasure);
      }
      if (measure !== null) updateMeasureHitAreaSelection(notation, measure);
      return;
    }
    const measure = resolveClickedMeasure(element, classes, analysis, measureMapping);
    if (measure !== null) focusMeasure(measure);
  };
  const renderOptions = {
    add_classes: true, oneSvgPerLine: true, responsive: 'resize',
    ...DEFAULT_SCORE_ENGRAVING_OPTIONS,
    foregroundColor: '#1e1d1a',
    paddingtop: 0, paddingbottom: 4, paddingleft: 2, paddingright: 3,
    clickListener,
  };
  const registerSystemEvents = (events) => {
    for (const event of events) {
      const svg = eventSvg(event);
      if (!svg || !Number.isFinite(event.left)) continue;
      if (!state.systems.has(svg)) state.systems.set(svg, []);
      state.systems.get(svg).push(event);
    }
  };
  const chunkWarpedEvents = new WeakSet();
  let chunkTempoMap = null;
  const progressive = mountProgressiveScore(notation, studioDisplay, {
    viewport: $('sheetViewport'),
    renderOptions,
    engravingOptions,
    chordsOff: !state.chordsEnabled,
    onChunkRendered(chunkState, events) {
      if (chunkTempoMap) warpTimelineEvents(events, chunkTempoMap, chunkWarpedEvents);
      registerSystemEvents(events);
      const installed = installChunkMeasureHitAreas(chunkState.el, measureMapping, (measure, barIndex) => {
        hitAreaJustHandled = true;
        focusMeasure(measure, barIndex);
      });
      if (installed) hitAreasInstalled = true;
    },
  });
  if (progressive) {
    const rawSequence = progressive.timeline.audio;
    const baseSecPerUnit = deriveProgressiveBaseSecPerUnit(progressive.timeline);
    chunkTempoMap = buildScoreTempoMap(studioDisplay, null, { baseSecPerUnit });
    progressiveTempoMap = chunkTempoMap;
    progressiveWarpedEvents = chunkWarpedEvents;
    progressiveAbcSource = studioDisplay;
    progressive.timeline.audio = rawSequence?.tracks
      ? buildProgressiveAudioMeta(studioDisplay, rawSequence, baseSecPerUnit, !state.chordsEnabled)
      : rawSequence;
    applyTempoMapToTimeline(progressive.timeline, chunkTempoMap, { warpedEvents: chunkWarpedEvents });
    progressiveScore = progressive;
    measureMapping = progressive.timeline.measureMapping;
    renderHighlights = createMeasureHighlights(notation, measureMapping);
    state.tune = null;
    state.timeline = progressive.timeline;
    player?.load(progressive.timeline);
    waterfall = new WaterfallCanvasRenderer(progressive.timeline.notes);
    updateTransport();
    updateFrame();
    return true;
  }
  const tunes = renderEngravedScore(notation, studioDisplay, renderOptions, engravingOptions);
  const [tune] = tunes;
  if (!tune) return false;
  const timeline = scoreTimeline(tune, { chordsOff: !state.chordsEnabled, abcSource: studioDisplay });
  if (!timeline.notes.length || !Number.isFinite(timeline.duration) || timeline.duration <= 0) {
    if (state.mode !== 'studio') notation.replaceChildren(h('p', '', 'Add pitched notes to preview and play the score.'));
    return false;
  }
  timeline.lastMeasure = timeline.events.reduce((last, event) => Math.max(last, (event.measureNumber ?? 0) + 1), 1);
  try { measureMapping = computeScoreMeasureMapping(tune); }
  catch { /* Playback can still highlight the rendered bar directly. */ }
  timeline.measureMapping = measureMapping;
  renderHighlights = createMeasureHighlights(notation, measureMapping);
  hitAreasInstalled = installMeasureHitAreas(notation, measureMapping, (measure, barIndex) => {
    hitAreaJustHandled = true;
    focusMeasure(measure, barIndex);
  });
  registerSystemEvents(timeline.events);
  state.tune = tune;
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
    node.textContent = valid ? '✓ Valid' : ($('abcEditor').value.trim() ? 'Playback pending' : '');
  } catch {
    resetScore();
    notation.replaceChildren(h('p', '', 'Unable to read this ABC draft.'));
    node.textContent = 'Unable to read this ABC draft.';
  }
  node.classList.toggle('error', !valid && Boolean($('abcEditor').value.trim()));
  const work = currentWork();
  mainHeading(work);
  studio.setScore({
    ...work,
    source: $('abcEditor').value,
    editionUrl: state.studioOrigin?.source,
    sourceInfo: buildStudioSourceInfo(),
  });
  syncStudioNotes();
  $('studioStatus').textContent = !$('draftStorageStatus').hidden ? 'Save failed' : valid ? 'Music ready' : 'Music pending';
  $('studioStatus').classList.toggle('is-ready', valid && $('draftStorageStatus').hidden);
  $('convertXml').disabled = !valid;
  return valid;
}
function setView(view) {
  state.view = view;
  pressed('sheetView', view === 'sheet');
  pressed('pianoView', view === 'piano');
  if (state.mode !== 'studio') {
    $('sheetPane').hidden = view !== 'sheet';
    $('waterfallPane').hidden = view !== 'piano';
  }
  updateFrame();
}
function currentMeasure() {
  return state.timeline ? measureNumberAt(state.timeline, state.position) : 0;
}
function markAnnotations(measure) {
  document.querySelectorAll('.note-card').forEach((button) => {
    const active = measure >= Number(button.dataset.from) && measure <= Number(button.dataset.to);
    button.classList.toggle('active', active);
    if (active) button.setAttribute('aria-current', 'true');
    else button.removeAttribute('aria-current');
  });
}
function focusMeasure(measure, barIndex) {
  const timeline = state.timeline;
  if (!timeline) return;
  if (progressiveScore) {
    if (Number.isInteger(barIndex)) progressiveScore.ensureBarRendered(barIndex);
    else progressiveScore.ensureMeasureRendered(measure);
  }
  const mapping = timeline.measureMapping;
  const barIndexes = Number.isInteger(barIndex)
    ? [barIndex]
    : (mapping?.measureToBars?.get(measure) ?? []);
  let entry = null;
  for (const bar of barIndexes) {
    entry = timeline.events.find((event) => event.elements?.flat()
      .some((node) => node?.classList?.contains(`abcjs-mm${bar}`)));
    if (entry) break;
  }
  if (!entry) {
    const offset = mapping?.firstMeasureNumber ?? 1;
    const playbackMeasure = measure - offset + 1;
    entry = timeline.measures.find((event) => event.measureNumber + 1 === playbackMeasure)
      ?? timeline.events.find((event) => event.measureNumber + 1 === playbackMeasure);
  }
  if (!entry) return;
  const playbackMeasure = (entry.measureNumber ?? 0) + 1;
  seekTo(entry.time);
  if (state.mode === 'studio') {
    const offset = mapping?.firstMeasureNumber ?? 1;
    studio.selectMeasure(measure - offset + 1, state.loop?.measure === playbackMeasure);
  }
  updateMeasureHitAreaSelection(notation, measure);
}

function jumpMeasure(measure) {
  progressiveScore?.ensureMeasureRendered(measure);
  const entry = state.timeline?.measures.find((event) => event.measureNumber + 1 === measure)
    ?? state.timeline?.events.find((event) => event.measureNumber + 1 === measure);
  if (entry) seekTo(entry.time);
}
function eventSvg(event) {
  return event?.elements?.flat().find((node) => node?.ownerSVGElement)?.ownerSVGElement;
}

function eventAtContextPoint(event) {
  const hitArea = event.target.closest?.('.abcjs-measure-hit-area');
  if (hitArea && state.timeline) {
    const bar = Number(hitArea.dataset.bar);
    if (Number.isInteger(bar)) {
      const matched = state.timeline.events.find((item) => item.elements?.flat()
        .some((node) => node?.classList?.contains(`abcjs-mm${bar}`)));
      if (matched) return matched;
    }
  }
  const svg = event.target.closest('svg');
  const events = state.systems.get(svg);
  if (!events?.length) return state.timeline?.events[state.currentEvent] ?? state.timeline?.events[0];
  if (event.type !== 'contextmenu' || !event.clientX && !event.clientY) {
    return events.find((item) => item.elements?.flat().some((node) => node?.contains(event.target))) ?? events[0];
  }
  const matrix = svg.getScreenCTM();
  if (!matrix) return events[0];
  const { x } = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
  let closest = events[0];
  for (const item of events) {
    if (item.left <= x && (closest.left > x || item.left > closest.left)) closest = item;
  }
  return closest;
}

function openSheetMenu(event) {
  if (state.mode !== 'studio') return;
  flushDraft();
  const timeline = state.timeline;
  if (!timeline) return;
  const hit = eventAtContextPoint(event);
  if (!hit) return;
  event.preventDefault();
  const measure = (hit.measureNumber ?? 0) + 1;
  const start = timeline.measures.find((item) => item.measureNumber === hit.measureNumber)?.time ?? hit.time;
  if (!player?.running) seekTo(start);
  const label = studio.selectMeasure(measure, state.loop?.measure === measure);
  openContextMenu({
    ...contextPoint(event, $('sheetViewport')), from: $('sheetViewport'), title: `Measure ${label}`,
    actions: [
      { label: 'Play selection', run: () => { if (state.timeline === timeline) playMeasure(measure, start); } },
      { label: 'Loop selection', run: () => { if (state.timeline === timeline) playMeasure(measure, start, true); } },
      { label: 'Edit in ABC', run: () => {
        if (state.timeline !== timeline) return;
        seekTo(start);
        studio.openMeasure(measure);
      } },
    ],
  });
}

function playMeasure(measure, start, looping = false) {
  const end = state.timeline.measures.find((item) => item.time > start)?.time ?? state.timeline.duration;
  player?.pause();
  sheetFollow.reset();
  state.loop = looping && end > start ? { start, end, measure } : null;
  player?.setLoop(state.loop);
  studio.selectMeasure(measure, !!state.loop);
  seekTo(start);
  togglePlayback();
}

function paintScore(event) {
  notation.querySelectorAll('.score-cursor').forEach((node) => node.remove());
  for (const node of state.activeNotes) node.classList?.remove('score-active');
  state.activeNotes = event?.elements?.flat().filter(Boolean) ?? [];
  const fragments = renderHighlights?.(event);
  const svg = eventSvg(event);
  if (!svg || event?.left == null) return;
  if (player?.running) {
    const bounds = fragments?.find((fragment) => fragment.svg === svg)?.bounds;
    const top = bounds?.y ?? event.top ?? 20;
    const height = bounds?.height ?? event.height ?? 54;
    for (const node of state.activeNotes) node.classList?.add('score-active');
    const line = document.createElementNS(svg.namespaceURI, 'line');
    line.setAttribute('class', 'score-cursor');
    for (const [key, value] of Object.entries({ x1: event.left - 4, x2: event.left - 4, y1: top, y2: top + height })) {
      line.setAttribute(key, value);
    }
    svg.append(line);
    if (!$('sheetPane').hidden) sheetFollow.update(line, svg);
  }
}
function updateTransport() {
  const active = !!state.timeline;
  for (const id of ['play','seek','restart','speed','toggleChords','mute','scoreDownload','scoreVideo','pianoView','scoreEdit','headerImport','studioExport','studioVolume']) {
    $(id).disabled = !active;
  }
  $('seek').max = state.timeline?.duration || 1;
  $('pianoCanvas').hidden = state.mode === 'studio' && !active;
  $('studioEmptyWaterfall').hidden = state.mode !== 'studio' || active;
  $('duration').textContent = timeLabel(state.timeline?.duration);
  const playing = !!player?.running;
  $('play').setAttribute('aria-label', playing ? 'Pause' : 'Play');
  setIcon($('play'), playing ? 'pause' : 'play');
}

function paintWaterfall() {
  const inStudio = studio.isWaterfallVisible();
  if (!waterfall || !(state.mode === 'library' && state.view === 'piano' || inStudio)) return;
  const canvas = $('pianoCanvas');
  const panel = $('pianoStage');
  const scale = inStudio ? Math.min(devicePixelRatio, 2) : 1;
  const width = inStudio ? panel.clientWidth : 1080;
  const height = inStudio ? panel.clientHeight : 560;
  if (width < 24 || height < 24) return;
  const pixelsWide = Math.round(width * scale);
  const pixelsHigh = Math.round(height * scale);
  if (canvas.width !== pixelsWide) canvas.width = pixelsWide;
  if (canvas.height !== pixelsHigh) canvas.height = pixelsHigh;
  const context = canvas.getContext('2d');
  if (!context) return;
  context.setTransform(scale, 0, 0, scale, 0, 0);
  waterfall.render(context, state.position, {
    x: 10, y: 8, width: width - 20, height: height - 16,
  }, 'dark');
}

new ResizeObserver(paintWaterfall).observe($('pianoStage'));
new ResizeObserver(() => {
  if ($('sheetPane').hidden || !state.timeline) return;
  if (!hitAreasInstalled) {
    if (progressiveScore) {
      for (const chunk of progressiveScore.chunks) {
        if (!chunk.rendered) continue;
        const ok = installChunkMeasureHitAreas(chunk.el, state.timeline.measureMapping, (measure, barIndex) => {
          hitAreaJustHandled = true;
          focusMeasure(measure, barIndex);
        });
        if (ok) hitAreasInstalled = true;
      }
    } else {
      hitAreasInstalled = installMeasureHitAreas(notation, state.timeline.measureMapping, (measure, barIndex) => {
        hitAreaJustHandled = true;
        focusMeasure(measure, barIndex);
      });
    }
  }
  if (state.currentEvent >= 0) paintScore(state.timeline.events[state.currentEvent]);
}).observe($('sheetViewport'));

function updateFrame() {
  if (state.timeline && player) state.position = player.time;
  if (progressiveScore && player?.running) {
    progressiveScore.ensureTimeRendered(progressiveTempoMap ? progressiveTempoMap.unwarpTime(state.position) : state.position);
  }
  $('elapsed').textContent = timeLabel(state.position);
  $('seek').value = state.position;
  if (!state.timeline) {
    studio.renderPosition(0, 0, 0, 0);
    return;
  }
  const eventIndex = lastIndexAt(state.timeline.events, state.position + .001, (event) => event.time);
  const measure = currentMeasure();
  if (!player?.running && state.wasPlaying) sheetFollow.reset();
  studio.renderPosition(measure, state.timeline.lastMeasure, state.position, state.timeline.duration);
  if (measure !== state.currentMeasure) {
    state.currentMeasure = measure;
    markAnnotations(measure);
  }
  if (eventIndex !== state.currentEvent || state.wasPlaying !== !!player?.running) {
    paintScore(state.timeline.events[eventIndex]);
    state.currentEvent = eventIndex;
    state.wasPlaying = !!player?.running;
  }
  paintWaterfall();
}
function seekTo(time) {
  if (state.loop && (time < state.loop.start || time >= state.loop.end)) {
    state.loop = null;
    player?.setLoop(null);
    studio.selectMeasure(null);
    updateMeasureHitAreaSelection(notation, null);
  }
  state.position = Math.max(0, Math.min(time, state.timeline?.duration ?? 0));
  progressiveScore?.ensureTimeRendered(progressiveTempoMap ? progressiveTempoMap.unwarpTime(state.position) : state.position);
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
      player.setVolume(state.mode === 'studio' ? state.studioVolume : 1);
      player.mute(state.muted);
      player.setLoop(state.loop);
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
    if (format === 'pdf') {
      const hasStudyNotes = state.mode === 'library' || state.sourceAbc === state.studioOriginalAbc;
      const annotations = (hasStudyNotes ? work?.annotations ?? [] : []).map((note, index) => ({
        id: String(index),
        kind: 'explanation',
        span: { startMeasure: note.from, endMeasure: note.to },
        label: note.label,
        body: note.text,
      }));
      const html = generateScorePdfHtml({
        abcSource: state.sourceAbc,
        fallbackTitle: work?.title,
        composer: work?.composer,
        annotations,
      });
      if (!printScoreHtml(html)) throw new Error('Could not open the print dialog.');
      status.textContent = 'Choose Save as PDF in the print dialog.';
      return;
    }
    if (format === 'audio') {
      const button = $('downloadAudio');
      button.disabled = true;
      status.textContent = 'Rendering WAV audio…';
      try {
        const blob = await renderScoreToWav(state.sourceAbc);
        saveFile(blob, 'audio/wav', 'wav', work?.title);
        status.textContent = 'WAV audio downloaded.';
      } finally {
        button.disabled = false;
      }
      return;
    }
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
  $('videoView').value = studio.isWaterfallVisible() && $('sheetPane').hidden ? 'piano' : state.view;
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
  window.open(siteUrl('studio', { score: origin.id }), '_blank', 'noopener');
});
$('sheetView').addEventListener('click', () => setView('sheet'));
$('pianoView').addEventListener('click', () => setView('piano'));
$('annotationsTab').addEventListener('click', () => { state.tab = 'annotations'; context(); });
$('editionTab').addEventListener('click', () => { state.tab = 'edition'; context(); });
$('studioEditorTab')?.addEventListener('click', () => { setStudioTab('editor'); });
$('studioAboutTab')?.addEventListener('click', () => { renderStudioSource(); setStudioTab('about'); });
$('studioTabs')?.addEventListener('keydown', (event) => {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key) || state.archiveDetail) return;
  event.preventDefault();
  const editor = event.key === 'Home' || (event.key !== 'End' && event.target.id === 'studioAboutTab');
  renderStudioSource();
  setStudioTab(editor ? 'editor' : 'about');
  $(editor ? 'studioEditorTab' : 'studioAboutTab').focus();
});
$('play').addEventListener('click', togglePlayback);
$('restart').addEventListener('click', () => {
  if (state.mode === 'studio') {
    playToken++;
    player?.pause();
    state.loop = null;
    player?.setLoop(null);
    studio.selectMeasure(null);
    updateMeasureHitAreaSelection(notation, null);
  }
  seekTo(0);
});
$('sheetViewport').addEventListener('contextmenu', openSheetMenu);
$('sheetViewport').addEventListener('keydown', (event) => {
  if (isContextKey(event)) openSheetMenu(event);
});
$('seek').addEventListener('input', () => seekTo(Number($('seek').value)));
$('speed').addEventListener('change', () => {
  state.rate = Number($('speed').value);
  player?.setRate(state.rate);
  updateFrame();
});
$('toggleChords').addEventListener('click', async () => {
  if ((!state.tune && !progressiveScore) || !state.timeline) return;
  const resume = Boolean(player?.running);
  const position = player ? player.time : state.position;
  const loop = state.loop;
  state.chordsEnabled = !state.chordsEnabled;
  pressed('toggleChords', state.chordsEnabled);
  $('toggleChords').setAttribute('aria-checked', String(state.chordsEnabled));
  const next = progressiveScore
    ? progressiveScore.rebuildTimeline({ chordsOff: !state.chordsEnabled })
    : scoreTimeline(state.tune, { chordsOff: !state.chordsEnabled, abcSource: progressiveAbcSource ?? $('abcEditor').value });
  if (progressiveScore && progressiveTempoMap) {
    const baseSecPerUnit = progressiveTempoMap.baseSecPerUnit;
    if (next.audio?.tracks) next.audio = buildProgressiveAudioMeta(progressiveAbcSource ?? $('abcEditor').value, next.audio, baseSecPerUnit, !state.chordsEnabled);
    applyTempoMapToTimeline(next, progressiveTempoMap, { warpedEvents: progressiveWarpedEvents ?? new WeakSet() });
  }
  next.lastMeasure = state.timeline.lastMeasure;
  next.measureMapping = state.timeline.measureMapping;
  state.timeline = next;
  waterfall = new WaterfallCanvasRenderer(next.notes);
  if (player) {
    const token = ++playToken;
    player.load(next);
    player.setRate(state.rate);
    player.setLoop(loop);
    player.seek(Math.min(position, next.duration));
    if (resume) {
      try {
        await player.prepare();
        if (token === playToken) player.start();
      } catch (error) { toast(error.message); }
    }
  }
  updateTransport();
  updateFrame();
});
$('mute').addEventListener('click', () => {
  state.muted = !state.muted;
  player?.mute(state.muted);
  $('mute').setAttribute('aria-label', state.muted ? 'Unmute' : 'Mute');
  $('mute').setAttribute('aria-pressed', String(state.muted));
  setIcon($('mute'), state.muted ? 'muted' : 'volume');
  $('studioVolumeValue').value = state.muted ? '0%' : `${Math.round(state.studioVolume * 100)}%`;
});
$('studioVolume').addEventListener('input', (event) => {
  state.studioVolume = Number(event.target.value) / 100;
  player?.setVolume(state.studioVolume);
  if (state.muted) $('mute').click();
  else $('studioVolumeValue').value = `${event.target.value}%`;
});
$('abcEditor').addEventListener('input', (event) => {
  const draft = state.studioDraft;
  if (event.inputType === 'insertFromPaste' && !draft.provenance && !draft.abc.trim() && $('abcEditor').value.trim()) {
    draft.provenance = notationSource($('abcEditor').value);
  }
  studio.recordEdit($('abcEditor').value);
  storeDraft();
  clearTimeout(pendingDraft);
  pendingDraft = setTimeout(drawDraft, 230);
});
$('newDraft').addEventListener('click', () => editDraft({ ...newDraft(), abc: starterAbc }));
$('openAbc').addEventListener('click', () => $('abcFile').click());
$('abcFile').addEventListener('change', async () => {
  const token = ++fileImportToken;
  const file = $('abcFile').files[0];
  $('abcFile').value = '';
  if (!file || state.mode !== 'studio') return;
  if (file.size > 320_000) { toast('Choose a score file under 320 KB.'); return; }
  const isMusicXml = /\.(musicxml|xml|mxl)$/i.test(file.name);
  const editor = $('abcEditor');
  const previousDraft = editor.value;
  const render = renderToken;
  try {
    const text = isMusicXml
      ? await extractMusicXml(file, { maxXmlBytes: 4_000_000, maxContainerBytes: 64_000 })
      : await file.text();
    if (token !== fileImportToken || render !== renderToken || editor.value !== previousDraft) return;
    const { abc, warnings } = isMusicXml ? parseMusicXmlForImport(text) : { abc: text, warnings: [] };
    const source = abc.trimStart();
    if (!source) throw new Error('The score file is empty.');
    if (source.length > maxAbcLength) throw new Error('Choose a score with up to 300,000 ABC characters.');
    const name = file.name.replace(/\.(abc|txt|musicxml|xml|mxl)$/i, '');
    const provenance = isMusicXml ? undefined : notationSource(abc, file.name);
    editDraft({ ...newDraft({ name }), abc: source, provenance }, null, { requirePlayable: isMusicXml });
    if (warnings.length) toast(warnings.join(' '));
  } catch (error) {
    if (token === fileImportToken && state.mode === 'studio') {
      toast(error?.message || 'The score file could not be read.');
    }
  }
});
$('convertXml').addEventListener('click', () => download('xml', $('editorStatus')));
$('headerImport').addEventListener('click', showImport);
$('studioExport').addEventListener('click', showImport);
$('studioDownloadVideo').addEventListener('click', () => {
  $('importDialog').close();
  showVideo();
});
$('scoreDownload').addEventListener('click', showImport);
$('downloadXml').addEventListener('click', () => download('xml', $('downloadStatus')));
$('downloadAbc').addEventListener('click', () => download('abc', $('downloadStatus')));
$('downloadAudio').addEventListener('click', () => download('audio', $('downloadStatus')));
$('printPdf').addEventListener('click', () => download('pdf', $('downloadStatus')));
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
    studio.focusFiles();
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
  } else if (event.code === 'Space' && state.timeline && !event.target.closest('button,a,[role="button"]')) {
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
  if (studioDeleteDialog.open) studioDeleteDialog.close();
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
  if (page === 'studio' && $('studioPanel')) $('studioPanel').hidden = true;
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
