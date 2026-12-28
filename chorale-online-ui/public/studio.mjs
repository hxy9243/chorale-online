import {
  buildScoreTiming, createVoiceResolver, parseAbcHeaderMetadata, parseCompatibleAbc, prepareAbcWithMap,
  updateAbcHeaderMetadata, validateKeySignature, validateMeter, validateTempo,
} from './vendor/chorale-score.mjs';
import {
  animateHorizontalScrollTo, attachSheetWheelZoom, beginPanelResize,
  calculateCenterScrollLeft, clampSheetZoom,
} from './vendor/chorale-workspace/workspace.mjs';
import { DEFAULT_TEMPO_BPM } from './music.mjs';
import { sourceUrl } from './score-source.mjs';
import { contextPoint, isContextKey } from './studio-menu.mjs';
import { createStudioPaneGrid, createStudioTabDrag } from './studio-panes.mjs';

const storageKey = 'chorale-online.studio.workspace';
const paneNames = ['sheet', 'editor', 'waterfall'];
const layouts = ['rows', 'columns', 'split-left', 'split-right'];
const halls = ['charcoal', 'walnut', 'velvet', 'conservatory'];
const measuresPerPage = 24;

function defaultLayout() {
  return {
    panes: ['sheet'], order: paneNames, layout: 'rows', rail: 'files',
    collapsed: matchMedia('(max-width: 700px)').matches, railWidth: null, hall: 'charcoal', sizes: {},
  };
}

function readLayout() {
  const defaults = defaultLayout();
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey));
    if (!saved) return defaults;
    return {
      panes: Array.isArray(saved.panes) ? paneNames.filter((pane) => saved.panes.includes(pane)) : defaults.panes,
      order: new Set(saved.order).size === paneNames.length && paneNames.every((pane) => saved.order.includes(pane))
        ? saved.order : defaults.order,
      layout: layouts.includes(saved.layout) ? saved.layout : defaults.layout,
      rail: ['analysis', 'playback'].includes(saved.rail) ? saved.rail : 'files',
      collapsed: typeof saved.collapsed === 'boolean' ? saved.collapsed : defaults.collapsed,
      railWidth: Number.isFinite(saved.railWidth) ? saved.railWidth : null,
      hall: halls.includes(saved.hall) ? saved.hall : defaults.hall,
      sizes: saved.sizes && typeof saved.sizes === 'object' ? saved.sizes : {},
    };
  } catch {
    return defaults;
  }
}

const fields = {
  title: { label: 'Title' },
  composer: { label: 'Composer' },
  key: { label: 'Key signature', validate: validateKeySignature },
  meter: { label: 'Meter', validate: validateMeter },
  tempo: { label: 'Tempo in beats per minute', validate: validateTempo },
};

export function measureSource(abc, parseOnly) {
  const { prepared, toOriginalOffset } = prepareAbcWithMap(abc);
  const tunes = parseCompatibleAbc(prepared, parseOnly);
  if (tunes.length !== 1) throw new Error('Measure Source requires one ABC tune.');
  const timing = buildScoreTiming(tunes[0], { voiceIdFor: createVoiceResolver(abc, toOriginalOffset) });
  const measures = new Map(timing.measures.map(({ measure }) => [measure, { number: measure, voices: new Map() }]));
  for (const [index, { voiceId, entries }] of timing.voices.entries()) {
    const label = voiceId.startsWith('voice-') ? String(index + 1) : voiceId;
    for (const { element, measure, offset, duration } of entries) {
      if (!Number.isInteger(element.startChar) || !Number.isInteger(element.endChar)) continue;
      const start = toOriginalOffset(element.startChar);
      const end = toOriginalOffset(element.endChar);
      if (end <= start || !abc.slice(start, end).trim()) continue;
      const voices = measures.get(measure).voices;
      const cell = voices.get(voiceId) ?? {
        id: `${voiceId}:${measure}`,
        voiceId,
        label,
        index,
        measureNumber: measure,
        start,
        end,
        ranges: [],
        events: [],
        closingBarRange: null,
        editable: true,
      };
      cell.start = Math.min(cell.start, start);
      cell.end = Math.max(cell.end, end);
      cell.ranges.push({ start, end });
      const onset = offset && Number.isFinite(offset.num) && offset.den > 0 ? offset.num / offset.den : 0;
      if (element.el_type === 'bar') {
        cell.closingBarRange = { start, end };
      } else {
        cell.events.push({
          range: { start, end },
          start: onset,
          duration: duration && Number.isFinite(duration.num) && duration.den > 0 ? duration.num / duration.den : 0,
        });
      }
      voices.set(voiceId, cell);
    }
  }
  for (const { voices } of measures.values()) {
    for (const cell of voices.values()) {
      while (cell.start < cell.end && /[ \t]/.test(abc[cell.start])) cell.start++;
      while (cell.end > cell.start && /[ \t]/.test(abc[cell.end - 1])) cell.end--;
      cell.events.sort((a, b) => a.range.start - b.range.start);
      cell.text = abc.slice(cell.start, cell.end);
      // Only allow inline edit when the cell range doesn't span across a newline.
      cell.editable = cell.end > cell.start && !cell.text.includes('\n');
    }
  }
  return { measures: [...measures.values()], voices: timing.voices.length, firstMeasure: timing.mapping.firstMeasureNumber };
}

export function alignMeasureSources(cells) {
  const sameOnset = (left, right) => Math.abs(left - right) < 1e-9;
  const onsets = [0, ...cells.flatMap((cell) => cell.events.map((event) => event.start))]
    .sort((left, right) => left - right)
    .filter((start, index, starts) => index === 0 || !sameOnset(start, starts[index - 1]));
  const sources = new Map(cells.map((cell) => {
    const columns = onsets.map(() => '');
    const bodyEnd = cell.closingBarRange?.start ?? cell.end;
    const text = cell.text ?? '';
    if (!cell.events.length) {
      columns[0] = text.slice(0, Math.max(0, bodyEnd - cell.start));
    } else {
      cell.events.forEach((event, index) => {
        const column = onsets.findIndex((start) => sameOnset(start, event.start));
        const start = index === 0 ? 0 : event.range.start - cell.start;
        const end = cell.events[index + 1]?.range.start ?? bodyEnd;
        if (column >= 0) columns[column] += text.slice(Math.max(0, start), Math.max(0, end - cell.start));
      });
    }
    const barline = cell.closingBarRange
      ? text.slice(Math.max(0, cell.closingBarRange.start - cell.start)).trim()
      : '';
    return [cell.id, { columns, barline }];
  }));
  return { onsets, sources };
}

export function applyMeasureEdit(source, cell, nextText) {
  if (!cell?.editable || cell.start < 0 || cell.end > source.length || cell.end <= cell.start) return source;
  return source.slice(0, cell.start) + nextText + source.slice(cell.end);
}

export function initStudio({ $, h, setAbc, seekMeasure, updateFrame, maxAbcLength, openContextMenu }) {
  const paneElements = { sheet: $('sheetPane'), editor: $('editorPanel'), waterfall: $('waterfallPane') };
  const toggles = [...document.querySelectorAll('[data-pane-toggle]')];
  const layoutButtons = [...document.querySelectorAll('[data-studio-layout]')];
  const sourceTabs = [$('studioMeasureTab'), $('studioRawTab')];
  const launcher = $('studioPaneLauncher');
  const menu = $('studioPaneMenu');
  const stage = $('stage');
  const editor = $('abcEditor');
  const railResize = $('studioRailResize');
  const documentRoot = document.documentElement;
  const railButtons = [...document.querySelectorAll('[data-rail-panel]')];
  let layout = readLayout();
  let active = false;
  let archive = false;
  let rawSource = false;
  let score = { source: '', title: 'Studio' };
  let metadata = {};
  let measureModel;
  let measurePage = 0;
  let selectedMeasure = null;
  let activeMetadataField;
  let zoom = 100;
  let detachWheelZoom;
  let draftId;
  let revisions = [];
  let revision = 0;
  const grid = createStudioPaneGrid(stage, paneElements, (key, sizes) => {
    layout.sizes[key] = sizes;
    saveLayout();
  });
  const drag = createStudioTabDrag(stage, $('studioPaneSnap'), () => active && !archive ? layout.panes.length : 0,
    () => layout.order, (arrangement) => {
      layout.layout = arrangement.layout;
      layout.order = arrangement.order;
      syncPanes();
      saveLayout();
    });

  function saveLayout() {
    try { localStorage.setItem(storageKey, JSON.stringify(layout)); } catch { /* Storage is optional. */ }
  }

  function syncRail() {
    if (!active) return;
    const min = Math.min(240, innerWidth - 40);
    const max = Math.max(min, innerWidth - 450);
    const width = Math.min(max, Math.max(min, layout.railWidth ?? Math.min(560, Math.round(innerWidth / 4))));
    $('workspace').style.setProperty('--studio-rail-width', `${width}px`);
    document.body.classList.toggle('studio-rail-collapsed', layout.collapsed);
    railResize.hidden = layout.collapsed;
    railResize.setAttribute('aria-valuenow', String(Math.round(width / innerWidth * 100)));
    $('workspaceSidebar').hidden = layout.collapsed;
    $('studioFileTools').hidden = layout.rail !== 'files';
    $('personalLibrary').hidden = layout.rail !== 'files';
    $('studioAnalysis').hidden = layout.rail !== 'analysis';
    $('studioPlayback').hidden = layout.rail !== 'playback';
    $('railTitle').textContent = layout.rail === 'files' ? 'Files' : layout.rail === 'analysis' ? 'Metadata' : 'Playback';
    const toggle = $('toggleStudioRail');
    toggle.setAttribute('aria-expanded', String(!layout.collapsed));
    toggle.title = layout.collapsed ? 'Expand sidebar' : 'Collapse sidebar';
    toggle.setAttribute('aria-label', toggle.title);
    const mobileExpand = $('studioExpandRail');
    if (mobileExpand) mobileExpand.setAttribute('aria-expanded', String(!layout.collapsed));
    for (const button of railButtons) {
      button.setAttribute('aria-pressed', String(!layout.collapsed && layout.rail === button.dataset.railPanel));
    }
    if (!layout.collapsed && layout.rail === 'analysis') renderAnalysis();
  }

  function syncPanes() {
    drag.cancel();
    if (!active) return;
    const visible = layout.order.filter((pane) => layout.panes.includes(pane));
    for (const [name, pane] of Object.entries(paneElements)) {
      pane.hidden = !visible.includes(name) || archive;
    }
    grid.render(archive ? [] : visible, layout.layout, layout.sizes);
    for (const button of toggles) {
      button.disabled = archive;
      button.setAttribute('aria-pressed', String(visible.includes(button.dataset.paneToggle) && !archive));
    }
    const empty = $('studioEmptyPanes');
    empty.hidden = visible.length !== 0 || archive;
    const first = paneElements[visible[0]];
    (first?.querySelector('[data-pane-strip]') ?? empty).append(launcher);
    if (visible.includes('editor') && !rawSource) renderMeasures();
    updateFrame();
  }

  function setPane(name, open) {
    layout.panes = open ? [...new Set([...layout.panes, name])] : layout.panes.filter((pane) => pane !== name);
    syncPanes();
    saveLayout();
  }

  function setLayout(name) {
    layout.layout = name;
    if (name.startsWith('split')) layout.panes = [...paneNames];
    syncPanes();
    saveLayout();
  }

  function getMeasures() {
    if (measureModel !== undefined) return measureModel;
    measureModel = null;
    if (score.source.length > maxAbcLength || !score.source.trim()) return measureModel;
    try {
      measureModel = measureSource(score.source, window.ABCJS.parseOnly);
    } catch { /* Raw Source remains available for scores the measure view cannot read. */ }
    return measureModel;
  }

  let editingCellId = null;
  let playingMeasure = null;
  let horizontalScroll = null;

  function scrollMeasureIntoView(number) {
    if (!active || rawSource || !layout.panes.includes('editor') || editingCellId !== null) return;
    const list = $('studioMeasureSource');
    if (!list || list.scrollWidth <= list.clientWidth) return;
    const card = list.querySelector(`[data-measure="${number}"]`);
    if (!card) return;
    horizontalScroll?.cancel();
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    horizontalScroll = animateHorizontalScrollTo(
      list,
      calculateCenterScrollLeft(list, card),
      reduced ? 0 : 200,
    );
  }

  function commitInlineEdit(cell, nextValue, navigateDelta = 0) {
    if (editingCellId !== cell.id) return;
    editingCellId = null;
    const allCells = [];
    const model = getMeasures();
    if (model) {
      for (const m of model.measures) {
        for (const c of m.voices.values()) {
          if (c.editable) allCells.push(c);
        }
      }
    }
    const nextIndex = navigateDelta !== 0
      ? allCells.findIndex((c) => c.id === cell.id) + navigateDelta
      : -1;
    const targetCellId = nextIndex >= 0 && nextIndex < allCells.length ? allCells[nextIndex].id : null;
    if (nextValue !== cell.text) {
      const updated = applyMeasureEdit(score.source, cell, nextValue);
      if (updated !== score.source) {
        recordEdit(updated);
        setAbc(updated);
        if (targetCellId) {
          requestAnimationFrame(() => beginInlineEdit(targetCellId));
        } else {
          requestAnimationFrame(() => {
            $('studioMeasureSource').querySelector(`[data-cell-id="${CSS.escape(cell.id)}"]`)?.focus({ preventScroll: true });
          });
        }
        return;
      }
    }
    if (targetCellId) {
      editingCellId = targetCellId;
      renderMeasures();
      requestAnimationFrame(() => {
        const input = $('studioMeasureSource').querySelector(`[data-cell-id="${CSS.escape(targetCellId)}"] input`);
        input?.focus({ preventScroll: true });
        input?.select();
      });
    } else {
      renderMeasures();
      $('studioMeasureSource').querySelector(`[data-cell-id="${CSS.escape(cell.id)}"]`)?.focus({ preventScroll: true });
    }
  }

  function cancelInlineEdit(cellId) {
    if (editingCellId !== cellId) return;
    editingCellId = null;
    renderMeasures();
    $('studioMeasureSource').querySelector(`[data-cell-id="${CSS.escape(cellId)}"]`)?.focus({ preventScroll: true });
  }

  function beginInlineEdit(cellId) {
    editingCellId = cellId;
    renderMeasures();
    const input = $('studioMeasureSource').querySelector(`[data-cell-id="${CSS.escape(cellId)}"] input`);
    input?.focus({ preventScroll: true });
    input?.select();
  }

  function renderMeasures() {
    const model = getMeasures();
    const list = $('studioMeasureSource');
    const previousScrollLeft = list.scrollLeft;
    list.replaceChildren();
    $('studioMeasurePages').hidden = true;
    if (!model?.measures.some(({ voices }) => voices.size)) {
      list.append(h('p', 'studio-source-message', score.source.trim()
        ? 'Open Raw Source to edit this notation.' : 'Open a score or paste ABC in Raw Source.'));
      return;
    }
    for (const { number, voices } of model.measures) {
      const cells = [...voices.values()];
      const { onsets, sources } = alignMeasureSources(cells);
      const card = h('section', 'studio-measure-card');
      card.dataset.measure = number;
      card.classList.toggle('is-selected', number === selectedMeasure);
      card.classList.toggle('is-playing', number === playingMeasure);
      const heading = h('button', 'studio-measure-heading', `Measure ${number}`);
      heading.type = 'button';
      heading.addEventListener('click', () => {
        selectMeasure(number - model.firstMeasure + 1);
        seekMeasure(number - model.firstMeasure + 1);
      });
      card.append(heading);
      const stack = h('div', 'studio-measure-voice-stack');
      stack.style.gridTemplateColumns = `minmax(2.25rem, max-content) repeat(${onsets.length}, max-content) minmax(max-content, 1fr)`;
      for (const cell of cells) {
        const { columns, barline } = sources.get(cell.id);
        const isEditing = editingCellId === cell.id && cell.editable;
        const row = h('div', 'studio-measure-voice' + (isEditing ? ' is-editing' : ''));
        row.dataset.voice = cell.index % 6;
        row.dataset.cellId = cell.id;
        row.title = cell.editable
          ? `Click to edit voice ${cell.label}, measure ${number} (Enter to save, Esc to cancel)`
          : `Voice ${cell.label}, measure ${number} (open Raw Source to edit multiline)`;
        if (!isEditing && cell.editable) {
          row.tabIndex = 0;
          row.setAttribute('role', 'button');
          row.setAttribute('aria-label', `Edit voice ${cell.label}, measure ${number}`);
        }
        row.append(h('strong', 'studio-measure-voice-label', cell.label));
        const body = h('div', 'studio-measure-voice-body');
        // Always keep beats rendered in grid area 1/1/2/-1 so entering edit mode never shifts column width.
        const beats = h('div', 'studio-measure-beats');
        if (isEditing) beats.setAttribute('aria-hidden', 'true');
        for (const value of columns) {
          beats.append(h('span', 'studio-measure-beat', value.trim()));
        }
        beats.append(h('span', 'studio-measure-barline', barline));
        body.append(beats);
        if (isEditing) {
          const wrapper = h('div', 'studio-measure-edit-wrapper');
          const ghost = h('span', 'studio-measure-edit-ghost', `${cell.text} `);
          ghost.setAttribute('aria-hidden', 'true');
          const input = h('input', 'studio-measure-edit-input');
          input.type = 'text';
          input.value = cell.text;
          input.size = Math.max(cell.text.length, 1);
          input.setAttribute('aria-label', `Edit voice ${cell.label}, measure ${number}`);
          input.spellcheck = false;
          input.autocapitalize = 'off';
          input.autocomplete = 'off';
          input.addEventListener('input', () => {
            ghost.textContent = `${input.value.length >= cell.text.length ? input.value : cell.text} `;
          });
          let settled = false;
          input.addEventListener('keydown', (event) => {
            if (event.isComposing) return;
            if (event.key === 'Escape') {
              event.preventDefault();
              event.stopPropagation();
              settled = true;
              cancelInlineEdit(cell.id);
            } else if (event.key === 'Enter') {
              event.preventDefault();
              event.stopPropagation();
              settled = true;
              commitInlineEdit(cell, input.value);
            } else if (event.key === 'Tab') {
              event.preventDefault();
              event.stopPropagation();
              settled = true;
              commitInlineEdit(cell, input.value, event.shiftKey ? -1 : 1);
            }
          });
          input.addEventListener('blur', () => {
            if (settled) return;
            settled = true;
            commitInlineEdit(cell, input.value);
          });
          wrapper.append(ghost, input);
          body.append(wrapper);
        } else if (cell.editable) {
          row.addEventListener('click', () => {
            selectMeasure(number - model.firstMeasure + 1);
            seekMeasure(number - model.firstMeasure + 1);
            beginInlineEdit(cell.id);
          });
          row.addEventListener('keydown', (event) => {
            if (event.key !== 'Enter' && event.key !== ' ') return;
            event.preventDefault();
            event.stopPropagation();
            selectMeasure(number - model.firstMeasure + 1);
            seekMeasure(number - model.firstMeasure + 1);
            beginInlineEdit(cell.id);
          });
        } else {
          row.addEventListener('click', () => {
            setRaw(true);
            editor.focus({ preventScroll: true });
            if (editor.value === score.source) editor.setSelectionRange(cell.start, cell.end);
          });
        }
        row.append(body);
        stack.append(row);
      }
      card.append(stack);
      list.append(card);
    }
    if (previousScrollLeft > 0) list.scrollLeft = previousScrollLeft;
  }

  function setRaw(raw, focus = false) {
    if (raw) editingCellId = null;
    rawSource = raw;
    for (const [index, tab] of sourceTabs.entries()) {
      const selected = index === Number(raw);
      tab.setAttribute('aria-selected', String(selected));
      tab.tabIndex = selected ? 0 : -1;
      if (selected && focus) tab.focus();
    }
    $('studioMeasurePanel').hidden = raw;
    $('studioRawPanel').hidden = !raw;
    if (!raw) renderMeasures();
  }

  function renderAnalysis() {
    const model = getMeasures();
    const detail = $('studioAnalysisDetails');
    detail.replaceChildren();
    const edition = $('studioEditionLink');
    edition.hidden = !score.editionUrl;
    if (score.editionUrl) edition.href = score.editionUrl;
    const source = score.sourceInfo;
    const hasScoreData = Boolean(model?.measures.some(({ voices }) => voices.size));
    const hasSourceData = Boolean(source && (source.label || source.url || source.license || source.edition || source.scope || source.archive || source.fileName || source.recordId));
    $('studioAnalysisEmpty').hidden = hasScoreData || hasSourceData;
    if (!hasScoreData && !hasSourceData) return;
    const items = [
      ['Key', metadata.key],
      ['Meter', metadata.meter],
      ['Tempo', metadata.tempoText || (hasScoreData ? `♩ = ${metadata.tempoBpm ?? DEFAULT_TEMPO_BPM}` : undefined)],
      ['Written measures', hasScoreData ? model.measures.length : undefined],
      ['Voices', hasScoreData ? model.voices : undefined],
    ];
    for (const [label, value] of items) {
      if (value != null) detail.append(h('dt', '', label), h('dd', '', value));
    }
    const appendLinkRow = (label, text, href) => {
      const dd = h('dd');
      const url = sourceUrl(href);
      if (url) {
        const link = h('a', 'edition-link', text);
        link.href = url;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        dd.append(link);
      } else {
        dd.textContent = text;
      }
      detail.append(h('dt', '', label), dd);
    };
    if (source?.label) appendLinkRow('Source', source.label, !source.url ? source.archiveUrl : '');
    if (source?.url) appendLinkRow('Source URL', source.url.replace(/^https?:\/\//, ''), source.url);
    if (source?.archive) appendLinkRow('Archive', source.archive, source.archiveUrl);
    if (source?.edition) detail.append(h('dt', '', 'Edition'), h('dd', '', source.edition));
    if (source?.scope) detail.append(h('dt', '', 'Excerpt'), h('dd', '', source.scope));
    if (source?.license) appendLinkRow('License', source.license, source.licenseUrl);
    if (source?.fileName) detail.append(h('dt', '', 'File'), h('dd', '', source.fileName));
    if (source?.recordId) detail.append(h('dt', '', 'Record ID'), h('dd', '', source.recordId));
  }

  function setScore(next) {
    if (score.source !== next.source) measureModel = undefined;
    score = next;
    metadata = parseAbcHeaderMetadata(score.source);
    $('studioCurrentTitle').textContent = score.title;
    $('studioCurrentTitle').title = score.title;
    $('studioPaperTitle').textContent = score.title;
    $('studioComposer').textContent = score.composer || 'Add composer';
    $('studioSheetKey').textContent = metadata.key || 'C';
    $('studioSheetMeter').textContent = metadata.meter || '4/4';
    $('studioSheetTempo').textContent = metadata.tempoText || `♩ = ${metadata.tempoBpm ?? DEFAULT_TEMPO_BPM}`;
    $('studioSheetHeading').hidden = !active || !score.source.trim();
    for (const button of document.querySelectorAll('[data-metadata]')) button.disabled = !score.source.trim();
    if (active && layout.panes.includes('editor') && !rawSource) renderMeasures();
    if (active && layout.rail === 'analysis' && !layout.collapsed) renderAnalysis();
  }

  function filterFiles() {
    const query = $('studioFileSearch').value.trim().toLocaleLowerCase();
    const list = $('scoreLibraryList');
    const rows = list.querySelectorAll('.score-library-item');
    const empty = list.querySelector('.result-empty');
    if (empty) empty.hidden = Boolean(query);
    const reorderable = !query && rows.length > 1;
    let matches = 0;
    for (const row of rows) {
      row.hidden = Boolean(query) && !row.textContent.toLocaleLowerCase().includes(query);
      row.classList.toggle('is-reorderable', reorderable);
      if (!row.hidden) matches++;
    }
    $('studioNoFiles').hidden = !query || matches > 0;
  }

  function syncHistory() {
    $('studioUndo').disabled = archive || revision <= 0;
    $('studioRedo').disabled = archive || revision >= revisions.length - 1;
    $('studioHistory').disabled = archive || !draftId;
  }

  function openDraft(draft) {
    if (draft.id === draftId) return;
    draftId = draft.id;
    revisions = [{ source: draft.abc, time: Date.now() }];
    revision = 0;
    measurePage = 0;
    selectedMeasure = null;
    $('sheetViewport').scrollTop = 0;
    $('studioPaperTrack').scrollLeft = 0;
    $('studioPlaybackSelection').textContent = 'No selection';
    syncHistory();
  }

  function recordEdit(value) {
    if (!revisions.length || value === revisions[revision].source) return;
    revisions = [...revisions.slice(0, revision + 1), { source: value, time: Date.now() }].slice(-40);
    revision = revisions.length - 1;
    syncHistory();
  }

  function restoreRevision(index) {
    if (archive || !revisions[index]) return;
    revision = index;
    setAbc(revisions[index].source);
    syncHistory();
  }

  function activate(enabled) {
    active = enabled;
    for (const id of ['studioHeader', 'studioRail', 'studioZoom', 'studioPlaybackMeasure', 'studioVolumeControl', 'studioPaneLauncher']) {
      $(id).hidden = !enabled;
    }
    for (const bar of document.querySelectorAll('[data-pane-strip]')) bar.hidden = !enabled;
    $('studioDownloadVideo').hidden = !enabled;
    $('sheetViewport').classList.toggle('chorale-sheet-scroll', enabled);
    $('sheetViewport').tabIndex = enabled ? 0 : -1;
    $('studioPaperTrack').tabIndex = enabled && zoom > 100 ? 0 : -1;
    if (enabled) {
      detachWheelZoom ??= attachSheetWheelZoom($('sheetViewport'), (steps) => setZoom(zoom + steps * 10));
      $('main').append($('dock'));
      documentRoot.dataset.theme = 'recital';
      documentRoot.dataset.hall = layout.hall;
      $('studioHall').value = layout.hall;
      syncRail();
      syncPanes();
    } else {
      detachWheelZoom?.();
      detachWheelZoom = undefined;
      drag.cancel();
      grid.reset();
      $('workspace').after($('dock'));
      $('workspaceSidebar').hidden = false;
      $('studioAnalysis').hidden = true;
      $('studioFileTools').hidden = true;
      $('studioSheetHeading').hidden = true;
      $('studioEmptyPanes').hidden = true;
      $('studioAnnotations').hidden = true;
      railResize.hidden = true;
      delete documentRoot.dataset.theme;
      delete documentRoot.dataset.hall;
    }
  }

  function selectArchive(showArchive) {
    archive = showArchive;
    if (!active) return;
    syncPanes();
    syncHistory();
  }

  function setZoom(next) {
    const viewport = $('sheetViewport');
    const track = $('studioPaperTrack');
    const previous = zoom;
    const heightOffset = viewport.getBoundingClientRect().top + viewport.clientHeight / 2 - $('paper').getBoundingClientRect().top;
    const horizontalCenter = (track.scrollLeft + track.clientWidth / 2) / Math.max(1, track.scrollWidth);
    zoom = clampSheetZoom(next);
    $('studioZoomValue').textContent = `${zoom}%`;
    track.style.setProperty('--studio-paper-zoom', zoom / 100);
    track.toggleAttribute('data-zoom-overflow', zoom > 100);
    track.tabIndex = zoom > 100 ? 0 : -1;
    if (viewport.scrollTop > 0) viewport.scrollTop += heightOffset * (zoom / previous - 1);
    track.scrollLeft = track.scrollWidth * horizontalCenter - track.clientWidth / 2;
    $('studioZoomOut').disabled = zoom === clampSheetZoom(zoom - 10);
    $('studioZoomIn').disabled = zoom === clampSheetZoom(zoom + 10);
  }

  function renderPosition(measure, total, elapsed, duration) {
    if (!active) return;
    const pickup = getMeasures()?.firstMeasure === 0 ? 1 : 0;
    const written = total && measure > 0 ? measure - pickup : null;
    $('studioMeasureNumber').value = total ? `m. ${measure - pickup} / ${total - pickup}` : 'm. —';
    $('seek').style.setProperty('--played', `${duration ? elapsed / duration * 100 : 0}%`);
    if (written !== playingMeasure) {
      playingMeasure = written;
      for (const card of $('studioMeasureSource').children) {
        card.classList.toggle('is-playing', written != null && Number(card.dataset.measure) === written);
      }
      if (written != null) scrollMeasureIntoView(written);
    }
  }

  function selectMeasure(playbackMeasure, looping = false) {
    const offset = getMeasures()?.firstMeasure ?? 1;
    selectedMeasure = playbackMeasure == null ? null : playbackMeasure - 1 + offset;
    for (const card of $('studioMeasureSource').children) {
      card.classList.toggle('is-selected', Number(card.dataset.measure) === selectedMeasure);
    }
    $('studioPlaybackSelection').textContent = selectedMeasure == null ? 'No selection'
      : `${looping ? 'Looping' : 'Measure'} ${selectedMeasure}`;
    if (selectedMeasure != null) scrollMeasureIntoView(selectedMeasure);
    return selectedMeasure;
  }

  function openMeasure(playbackMeasure) {
    const number = selectMeasure(playbackMeasure);
    const index = getMeasures()?.measures.findIndex((measure) => measure.number === number);
    if (index >= 0) measurePage = Math.floor(index / measuresPerPage);
    setPane('editor', true);
    setRaw(false);
    const card = $('studioMeasureSource').querySelector(`[data-measure="${number}"]`);
    card?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    card?.querySelector('button')?.focus({ preventScroll: true });
  }

  $('toggleStudioRail').addEventListener('click', () => {
    layout.collapsed = !layout.collapsed;
    syncRail();
    saveLayout();
  });
  $('studioExpandRail')?.addEventListener('click', () => {
    layout.collapsed = !layout.collapsed;
    syncRail();
    saveLayout();
  });
  for (const button of railButtons) {
    button.addEventListener('click', () => {
      const panel = button.dataset.railPanel;
      layout.collapsed = !layout.collapsed && layout.rail === panel;
      layout.rail = panel;
      syncRail();
      saveLayout();
    });
  }
  $('studioFileSearch').addEventListener('input', filterFiles);

  railResize.addEventListener('pointerdown', (event) => {
    beginPanelResize(event, railResize, {
      direction: 'right', size: $('workspaceSidebar').getBoundingClientRect().right,
      clamp: (width) => width,
      onResize(width) { layout.railWidth = width; syncRail(); },
      onFinish: saveLayout,
    });
  });
  railResize.addEventListener('keydown', (event) => {
    if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    layout.railWidth = $('workspaceSidebar').getBoundingClientRect().right + (event.key === 'ArrowLeft' ? -12 : 12);
    syncRail();
    saveLayout();
  });
  window.addEventListener('resize', () => { if (active) syncRail(); });

  for (const button of toggles) button.addEventListener('click', () => {
    const pane = button.dataset.paneToggle;
    setPane(pane, !layout.panes.includes(pane));
  });
  for (const button of document.querySelectorAll('[data-pane-close]')) button.addEventListener('click', () => {
    const pane = button.dataset.paneClose;
    setPane(pane, false);
    toggles.find((item) => item.dataset.paneToggle === pane)?.focus();
  });
  for (const button of document.querySelectorAll('[data-pane-open]')) button.addEventListener('click', () => {
    menu.hidePopover();
    setPane(button.dataset.paneOpen, true);
  });
  for (const button of layoutButtons) button.addEventListener('click', () => {
    menu.hidePopover();
    setLayout(button.dataset.studioLayout);
  });
  menu.addEventListener('beforetoggle', (event) => {
    if (event.newState !== 'open') return;
    const box = launcher.getBoundingClientRect();
    menu.style.left = `${Math.max(8, Math.min(box.x, innerWidth - 196))}px`;
    menu.style.top = `${Math.max(8, Math.min(box.bottom + 4, innerHeight - 310))}px`;
    for (const button of layoutButtons) {
      button.setAttribute('aria-pressed', String(button.dataset.studioLayout === layout.layout));
    }
  });

  for (const [name, pane] of Object.entries(paneElements)) {
    const tab = pane.querySelector('.studio-pane-tab');
    const label = tab.firstChild.textContent.trim();
    tab.tabIndex = 0;
    function openTabMenu(event) {
      event.preventDefault();
      openContextMenu({
        ...contextPoint(event, tab), from: tab, title: label,
        actions: [
          { label: 'Close pane', run: () => {
            setPane(name, false);
            toggles.find((item) => item.dataset.paneToggle === name)?.focus();
          } },
          { label: 'Arrange in rows', run: () => setLayout('rows') },
          { label: 'Arrange in columns', run: () => setLayout('columns') },
        ],
      });
    }
    tab.addEventListener('contextmenu', openTabMenu);
    tab.addEventListener('keydown', (event) => { if (isContextKey(event)) openTabMenu(event); });
    tab.addEventListener('pointerdown', (event) => drag.begin(event, tab, name));
  }

  for (const [index, tab] of sourceTabs.entries()) {
    tab.addEventListener('click', () => setRaw(Boolean(index)));
    tab.addEventListener('keydown', (event) => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      setRaw(event.key === 'End' || (event.key !== 'Home' && !rawSource), true);
    });
  }
  $('studioPreviousMeasures').addEventListener('click', () => { measurePage--; renderMeasures(); });
  $('studioNextMeasures').addEventListener('click', () => { measurePage++; renderMeasures(); });
  // Match Chorale's AbcEditor: vertical mouse wheel scrolls the horizontal measure timeline.
  $('studioMeasureSource').addEventListener('wheel', (event) => {
    const list = $('studioMeasureSource');
    const maximum = Math.max(0, list.scrollWidth - list.clientWidth);
    if (maximum <= 0 || event.ctrlKey || event.metaKey || Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
    list.scrollLeft = Math.max(0, Math.min(maximum, list.scrollLeft + event.deltaY));
    event.preventDefault();
  }, { passive: false });
  $('studioZoomOut').addEventListener('click', () => setZoom(zoom - 10));
  $('studioZoomIn').addEventListener('click', () => setZoom(zoom + 10));
  $('studioZoomFit').addEventListener('click', () => setZoom(100));
  $('sheetViewport').addEventListener('keydown', (event) => {
    if (!active || !(event.ctrlKey || event.metaKey) || !['+', '=', '-', '0'].includes(event.key)) return;
    event.preventDefault();
    setZoom(event.key === '0' ? 100 : zoom + (event.key === '-' ? -10 : 10));
  });

  $('studioHistory').addEventListener('click', () => {
    const entries = $('studioHistoryEntries');
    entries.replaceChildren();
    for (let index = revisions.length - 1; index >= 0; index--) {
      const { time } = revisions[index];
      const row = h('li');
      const button = h('button', 'button', index === revision ? 'Current revision' : `Revision ${index + 1}`);
      button.type = 'button';
      button.disabled = index === revision;
      button.addEventListener('click', () => {
        restoreRevision(index);
        $('studioHistoryDialog').close();
      });
      row.append(button, h('span', '', new Date(time).toLocaleTimeString()));
      entries.append(row);
    }
    $('studioHistoryDialog').showModal();
  });
  $('studioUndo').addEventListener('click', () => restoreRevision(revision - 1));
  $('studioRedo').addEventListener('click', () => restoreRevision(revision + 1));
  document.addEventListener('keydown', (event) => {
    if (!active || archive || event.altKey || !(event.ctrlKey || event.metaKey)
      || document.querySelector('dialog[open]') || event.target.matches('input,select')
      || !['z', 'y'].includes(event.key.toLowerCase())) return;
    event.preventDefault();
    const redo = event.shiftKey || event.key.toLowerCase() === 'y';
    restoreRevision(revision + (redo ? 1 : -1));
  });

  $('studioSettings').addEventListener('click', () => $('studioSettingsDialog').showModal());
  $('studioHall').addEventListener('change', (event) => {
    layout.hall = event.target.value;
    documentRoot.dataset.hall = layout.hall;
    saveLayout();
  });
  $('resetStudioLayout').addEventListener('click', () => {
    layout = { ...defaultLayout(), hall: layout.hall };
    syncRail();
    syncPanes();
    saveLayout();
    $('studioSettingsDialog').close();
  });

  for (const button of document.querySelectorAll('[data-metadata]')) button.addEventListener('click', () => {
    const field = button.dataset.metadata;
    activeMetadataField = field;
    $('studioMetadataLabel').textContent = fields[field].label;
    $('studioMetadataValue').value = field === 'tempo' ? String(metadata.tempoBpm ?? DEFAULT_TEMPO_BPM)
      : metadata[field] ?? (field === 'title' ? score.title : '');
    $('studioMetadataError').textContent = '';
    $('studioMetadataDialog').showModal();
    $('studioMetadataValue').select();
  });
  $('studioMetadataForm').addEventListener('submit', (event) => {
    event.preventDefault();
    const field = activeMetadataField;
    const input = $('studioMetadataValue').value.trim();
    const validation = fields[field].validate?.(input);
    if (validation && !validation.valid) {
      $('studioMetadataError').textContent = validation.error;
      return;
    }
    const change = field === 'tempo'
      ? { tempoBpm: validation.bpm, tempoUnit: metadata.tempoUnit ?? validation.tempoUnit }
      : { [field]: validation?.value ?? input };
    const source = updateAbcHeaderMetadata(editor.value, change);
    recordEdit(source);
    setAbc(source);
    $('studioMetadataDialog').close();
  });

  return {
    activate, selectArchive, setScore, filterFiles, openDraft, recordEdit, renderPosition, selectMeasure, openMeasure,
    isWaterfallVisible: () => active && !archive && layout.panes.includes('waterfall'),
    focusFiles() {
      layout.rail = 'files';
      layout.collapsed = false;
      syncRail();
      saveLayout();
      $('studioFileSearch').focus();
    },
  };
}
