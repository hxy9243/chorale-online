import { Player, lastIndexAt, measureNumberAt, scoreTimeline, timeLabel } from './music.mjs';
import {
  exportToMusicXml, extractMusicXml, generateScorePdfHtml, hideSyntheticTupletRests,
  parseMusicXmlForImport, prepareAbcForEngraving, printScoreHtml, WaterfallCanvasRenderer,
} from './vendor/chorale-score.mjs';
import { recordVideo, recordingType } from './video.mjs';
import { getResource } from './preview.mjs';

const $ = (id) => document.getElementById(id);
const h = (tag, classes, value) => {
  const node = document.createElement(tag);
  if (classes) node.className = classes;
  if (value != null) node.textContent = value;
  return node;
};
const iconPaths = {
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4.5 4.5"/>',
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
const scoreCache = new Map();
const studioPlaceholder = { title: 'ABC Studio', composer: '', collection: 'Private workspace' };
const state = {
  mode: 'library', source: 'curated', tab: 'annotations', view: 'sheet',
  archive: null, archiveList: [], archiveDetail: null, page: 1, matches: 0,
  entry: null, studioOrigin: null, sourceAbc: '', timeline: null, position: 0,
  currentEvent: -1, currentMeasure: -1, activeNotes: [],
  rate: 1, muted: false,
};
let audio;
let player;
let waterfall;
let playToken = 0;
let renderToken = 0;
let archiveToken = 0;
let pendingSearch, pendingDraft, toastTimer, recording;
let fileImportToken = 0;
const maxAbcLength = 80_000;
const engravingOptions = { preserveInlineTempo: true };
const notation = $('notation');
const storageKey = 'chorale-online-abc-v2';
const drafts = storedDraft();

function storedDraft() {
  try {
    const data = JSON.parse(sessionStorage.getItem(storageKey));
    if (data?.abc) return data;
  } catch { /* Browser storage may be unavailable. */ }
  return { abc: {}, last: 'free' };
}
function storeDraft() {
  const id = state.studioOrigin?.id ?? 'free';
  drafts.abc[id] = $('abcEditor').value;
  drafts.last = id;
  try {
    sessionStorage.setItem(storageKey, JSON.stringify(drafts));
  } catch { /* The current draft still works when storage is full or disabled. */ }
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
function labelFor(work) {
  return [work.composer, work.work ?? work.instruments].filter(Boolean).join(' · ');
}
function fold(text) {
  return (text ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}
function filterCatalog(query) {
  const terms = fold(query).split(' ').filter(Boolean);
  return catalog.filter((item) => {
    const key = fold([item.title, item.composer, item.work, item.collection, item.instrument, item.period].join(' '));
    return terms.every((term) => key.includes(term));
  });
}
function updateResults(message) {
  const isArchive = state.source === 'archive';
  pressed('curatedTab', !isArchive);
  pressed('archiveTab', isArchive);
  $('resultLabel').textContent = isArchive ? 'Archive results' : 'Reviewed editions';
  $('archiveAttribution').hidden = !isArchive || state.archive?.source !== 'pdmx';
  const query = $('search').value.trim();
  const items = isArchive ? state.archiveList : filterCatalog(query);
  const count = isArchive ? (query ? state.matches : state.archive?.count) : items.length;
  $('resultCount').textContent = count == null ? '' : count.toLocaleString();
  const root = $('results');
  const focusedId = document.activeElement?.closest('#results button')?.dataset.id;
  root.replaceChildren();
  if (message || !items.length) {
    const empty = message || (isArchive && !query
      ? (state.archive ? 'Search the archive by title, composer, or instrument.' : 'No local archive is connected.')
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
        if (isArchive) showArchive(item);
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
    Object.assign(state, { archive: data.info, archiveList: data.results ?? [], matches: data.matches ?? 0 });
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
  if (state.source === 'archive') pendingSearch = setTimeout(archiveSearch, 110);
  else updateResults();
}

function currentWork() {
  if (state.mode === 'studio') {
    const header = (key) => state.sourceAbc.match(new RegExp('^' + key + ':\\s*(.+)$', 'm'))?.[1]?.trim();
    return { ...(state.studioOrigin ?? studioPlaceholder),
      title: header('T') ?? studioPlaceholder.title,
      composer: header('C') ?? state.studioOrigin?.composer ?? '',
      collection: studioPlaceholder.collection,
    };
  }
  return state.entry;
}

function setMode(mode) {
  state.mode = mode;
  const studio = mode === 'studio';
  pressed('libraryMode', !studio);
  pressed('studioMode', studio);
  $('studyPanel').hidden = studio;
  $('editorPanel').hidden = !studio;
  $('scoreEdit').hidden = studio;
  $('archiveDetail').hidden = true;
  $('scoreToolbar').hidden = false;
  $('stage').hidden = false;
  document.body.classList.toggle('studio', studio);
}
function mainHeading(work) {
  $('readerTrail').textContent = work.collection ?? 'Private archive';
  $('workTitle').textContent = work.title;
  splitMeta($('workMeta'), [work.composer, work.work, work.instrument, work.period]);
  $('nowTitle').textContent = work.title;
  $('nowComposer').textContent = work.composer ?? '';
  const studio = state.mode === 'studio';
  $('scoreEdition').replaceChildren(h('span', '', studio ? 'ABC preview' : 'Score excerpt'),
    h('span', '', studio ? 'Browser draft' : work.scope));
  $('paperFoot').replaceChildren(h('span', '', studio ? 'ABC notation' : work.edition),
    h('span', '', studio ? 'Chorale Online' : 'Public domain'));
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
    for (const [key, value] of [['Edition', work.edition], ['Excerpt', work.scope], ['Status', 'Public-domain historical edition']]) {
      info.append(h('dt', '', key), h('dd', '', value));
    }
    const link = h('a', 'edition-link', 'View source edition ↗');
    link.href = work.source;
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

function showArchive(item) {
  clearTimeout(pendingDraft);
  renderToken++;
  resetScore();
  state.archiveDetail = item;
  setMode('library');
  $('scoreToolbar').hidden = true;
  $('stage').hidden = true;
  $('archiveDetail').hidden = false;
  mainHeading({ ...item, collection: 'Private archive', instrument: item.instruments });
  const root = $('archiveDetail');
  root.replaceChildren(h('h2', '', 'Archive metadata'), h('p', '', 'This record is available for discovery. Check the original source and its edition before using the score.'));
  const details = h('dl');
  for (const [label, value] of [
    ['Title', item.title], ['Composer', item.composer],
    ['Instrumentation', item.instruments], ['Year', item.year], ['Key', item.musical_key],
    ['License conflict', { true: 'Reported', false: 'None reported', unknown: 'Unknown' }[item.license_conflict]],
  ]) {
    if (value) details.append(h('dt', '', label), h('dd', '', value));
  }
  root.append(details);
  context();
  updateResults();
  writeLocation(null);
}

function writeLocation(work, mode = 'library') {
  const next = new URL(location.href);
  next.search = work ? '?score=' + encodeURIComponent(work.id) : '';
  if (mode === 'studio') next.searchParams.set('view', 'abc');
  if (next.search === location.search) return;
  try { history.pushState({}, '', next); }
  catch { /* Some local previews restrict URL updates. */ }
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
  if (updateUrl) writeLocation(work);
  notation.replaceChildren(h('p', '', 'Loading notation…'));
  try {
    let abc = scoreCache.get(work.id);
    if (!abc) {
      const response = await getResource('/scores/' + encodeURIComponent(work.id) + '.abc');
      if (!response.ok) throw new Error('The score could not be loaded.');
      abc = await response.text();
      scoreCache.set(work.id, abc);
    }
    if (token === renderToken) drawScore(abc);
  } catch (error) {
    if (token === renderToken) notation.replaceChildren(h('p', '', error.message));
  }
}
function openStudio(copy = false, updateUrl = true) {
  renderToken++;
  clearTimeout(pendingDraft);
  if (copy && state.sourceAbc && state.entry) {
    state.studioOrigin = state.entry;
    $('abcEditor').value = drafts.abc[state.entry.id] ?? state.sourceAbc;
    storeDraft();
  }
  state.archiveDetail = null;
  setMode('studio');
  setView('sheet');
  updateResults();
  drawDraft();
  if (updateUrl) writeLocation(state.studioOrigin, 'studio');
  if (copy) $('abcEditor').focus({ preventScroll: true });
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
function isSingleAbcScore(source) {
  return source.length <= maxAbcLength && source.trimStart().match(/^X:/gm)?.length === 1 && /^K:/m.test(source);
}

function validateConvertedDraft(source) {
  if (!isSingleAbcScore(source)) throw new Error('MusicXML must convert to one ABC score of up to 80,000 characters.');
  const [tune] = window.ABCJS.parseOnly(prepareAbcForEngraving(source, engravingOptions));
  const tracks = tune?.setUpAudio().tracks ?? [];
  if (!tracks.some((track) => track.some((note) => note.cmd === 'note' && note.pitch >= 0 && note.pitch <= 127 && note.duration > 0))) {
    throw new Error('The MusicXML score has no playable notes.');
  }
}

function drawScore(raw) {
  resetScore();
  state.sourceAbc = raw;
  if (!raw.trim()) {
    notation.replaceChildren(h('p', '', 'Paste or open an ABC score to see its notation here.'));
    return false;
  }
  if (!isSingleAbcScore(raw)) {
    notation.replaceChildren(h('p', '', 'Use one ABC tune with X: and K: headers (up to 80,000 characters).'));
    return false;
  }
  // Preserve original headers for file export while excluding study notes from engraving.
  const display = raw.trimStart().replace(/^[NO]:[^\n]*\n/gm, '');
  const tunes = window.ABCJS.renderAbc(notation, prepareAbcForEngraving(display, engravingOptions), {
    add_classes: true, oneSvgPerLine: true, responsive: 'resize',
    staffwidth: 690, foregroundColor: '#26231d',
    paddingtop: 0, paddingbottom: 4, paddingleft: 2, paddingright: 3,
    clickListener(element) {
      const timing = state.timeline?.events.find((event) => event.startChar === element.startChar
        || event.startCharArray?.includes(element.startChar));
      if (timing) seekTo(timing.time);
    },
  });
  const [tune] = tunes;
  if (!tune) return false;
  hideSyntheticTupletRests(display, tunes, { ...engravingOptions, engraving: true });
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
  return valid;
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

function saveFile(body, type, extension) {
  const title = currentWork()?.title || 'score';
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
function musicXml() {
  const xml = exportToMusicXml({ abcSource: state.sourceAbc, fallbackTitle: currentWork()?.title });
  const parsed = new DOMParser().parseFromString(xml, 'application/xml');
  if (parsed.querySelector('parsererror') || parsed.documentElement.localName !== 'score-partwise'
    || !parsed.querySelector('note pitch')) {
    throw new Error('This ABC draft could not be converted to a MusicXML score.');
  }
  const provenance = state.mode === 'studio' ? state.studioOrigin : state.entry;
  if (provenance) {
    const root = parsed.documentElement;
    let identification = root.querySelector('identification');
    if (!identification) {
      identification = parsed.createElement('identification');
      root.insertBefore(identification, root.querySelector('defaults,credit,part-list'));
    }
    const source = parsed.createElement('source');
    source.textContent = provenance.edition + ' | ' + provenance.source;
    const existingSource = identification.querySelector('source');
    if (existingSource) existingSource.replaceWith(source);
    else identification.insertBefore(source, identification.querySelector('relation,miscellaneous'));
  }
  return new XMLSerializer().serializeToString(parsed);
}
function download(format, status) {
  flushDraft();
  status.classList.remove('error');
  try {
    if (!state.timeline) throw new Error('Open a playable score or complete the ABC draft first.');
    if (format === 'pdf') {
      const work = currentWork();
      const annotations = state.mode === 'library' ? (work?.annotations ?? []).map((note, index) => ({
        id: String(index),
        kind: 'explanation',
        span: { startMeasure: note.from, endMeasure: note.to },
        label: note.label,
        body: note.text,
      })) : [];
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
    if (format === 'abc') saveFile(state.sourceAbc, 'text/plain;charset=utf-8', 'abc');
    else saveFile(musicXml(), 'application/vnd.recordare.musicxml+xml', 'musicxml');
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
$('libraryMode').addEventListener('click', () => selectScore(state.entry ?? catalog[0], true));
$('studioMode').addEventListener('click', () => { if (state.mode !== 'studio') openStudio(); });
$('scoreEdit').addEventListener('click', () => openStudio(true));
$('sheetView').addEventListener('click', () => setView('sheet'));
$('pianoView').addEventListener('click', () => setView('piano'));
$('annotationsTab').addEventListener('click', () => { state.tab = 'annotations'; context(); });
$('editionTab').addEventListener('click', () => { state.tab = 'edition'; context(); });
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
$('abcEditor').addEventListener('input', () => {
  storeDraft();
  clearTimeout(pendingDraft);
  pendingDraft = setTimeout(drawDraft, 230);
});
$('openAbc').addEventListener('click', () => $('abcFile').click());
$('abcFile').addEventListener('change', async () => {
  const token = ++fileImportToken;
  const file = $('abcFile').files[0];
  $('abcFile').value = '';
  if (!file) return;
  if (file.size > 320_000) { toast('Choose a score file under 320 KB.'); return; }
  const isMusicXml = /\.(musicxml|xml|mxl)$/i.test(file.name);
  const editor = $('abcEditor');
  const previousDraft = editor.value;
  const previousOrigin = state.studioOrigin;
  try {
    const { abc, warnings } = isMusicXml
      ? parseMusicXmlForImport(await extractMusicXml(file, { maxXmlBytes: 4_000_000, maxContainerBytes: 64_000 }))
      : { abc: await file.text(), warnings: [] };
    if (token !== fileImportToken || state.mode !== 'studio' || editor.value !== previousDraft || state.studioOrigin !== previousOrigin) return;
    const draft = abc.trimStart();
    if (!draft.trim()) throw new Error('The score file is empty.');
    if (draft.length > maxAbcLength) throw new Error('Choose a score with up to 80,000 ABC characters.');
    if (isMusicXml) validateConvertedDraft(draft);
    clearTimeout(pendingDraft);
    editor.value = draft;
    state.studioOrigin = null;
    if (!drawDraft() && isMusicXml) {
      editor.value = previousDraft;
      state.studioOrigin = previousOrigin;
      drawDraft();
      throw new Error('Could not engrave the converted score.');
    }
    storeDraft();
    writeLocation(null, 'studio');
    if (warnings.length) toast(warnings.join(' '));
  } catch (error) {
    if (token === fileImportToken && state.mode === 'studio') {
      toast(error?.message || 'The score file could not be read.');
    }
  }
});
$('convertXml').addEventListener('click', () => download('xml', $('editorStatus')));
$('headerImport').addEventListener('click', showImport);
$('scoreDownload').addEventListener('click', showImport);
$('downloadXml').addEventListener('click', () => download('xml', $('downloadStatus')));
$('downloadAbc').addEventListener('click', () => download('abc', $('downloadStatus')));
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
$('openCatalog').addEventListener('click', () => {
  document.body.classList.toggle('catalog-open');
  if (document.body.classList.contains('catalog-open')) $('search').focus();
});
$('closeCatalog').addEventListener('click', () => {
  document.body.classList.remove('catalog-open');
  $('openCatalog').focus();
});
document.addEventListener('keydown', (event) => {
  if (event.ctrlKey || event.metaKey || event.altKey || document.querySelector('dialog[open]')
    || event.target.closest('input,textarea,select,button,a') || event.target.isContentEditable) return;
  if (event.key === '/') {
    event.preventDefault();
    document.body.classList.add('catalog-open');
    $('search').focus();
  } else if (event.code === 'Space' && state.timeline) {
    event.preventDefault();
    togglePlayback();
  }
});

async function openLocation() {
  const params = new URLSearchParams(location.search);
  const id = params.get('score');
  const entry = catalog.find((item) => item.id === id);
  if (params.get('view') === 'abc') {
    if (entry && state.studioOrigin?.id !== entry.id) {
      await selectScore(entry);
      openStudio(true, false);
    } else openStudio(false, false);
  } else await selectScore(entry ?? catalog[0]);
}
async function init() {
  try {
    const response = await getResource('/catalog.json');
    if (!response.ok) throw new Error('Catalog unavailable');
    catalog = await response.json();
    $('abcEditor').value = typeof drafts.abc[drafts.last] === 'string' ? drafts.abc[drafts.last] : '';
    state.studioOrigin = catalog.find((item) => item.id === drafts.last) ?? null;
    window.addEventListener('popstate', openLocation);
    await openLocation();
    getResource('/api/archive').then((archive) => archive.ok ? archive.json() : {}).then((data) => {
      state.archive = data.info ?? null;
    }).catch(() => {});
  } catch {
    $('readerTrail').textContent = 'Catalog unavailable';
    notation.replaceChildren(h('p', '', 'Reload the page to try again.'));
  }
}
updateTransport();
init();
