import { measureHighlightBounds } from './vendor/chorale-score.mjs';

function renderedBar(event) {
  for (const element of event?.elements?.flat() ?? []) {
    const measureClass = [...(element?.classList ?? [])].find((name) => /^abcjs-mm\d+$/.test(name));
    if (measureClass) return Number(measureClass.slice(8));
  }
  return Number.isInteger(event?.measureNumber) ? event.measureNumber : null;
}

export function clipHighlight(bounds, viewBox) {
  if (!viewBox?.width || !viewBox.height) return bounds;
  const x = Math.max(bounds.x, viewBox.x);
  const y = Math.max(bounds.y, viewBox.y);
  const right = Math.min(bounds.x + bounds.width, viewBox.x + viewBox.width);
  const bottom = Math.min(bounds.y + bounds.height, viewBox.y + viewBox.height);
  if (right <= x || bottom <= y) return null;
  return { x, y, width: right - x, height: bottom - y };
}

export function getRenderedMeasureCount(container) {
  const indexes = [...container.querySelectorAll('[class*="abcjs-mm"]')].flatMap((element) => (
    [...element.classList].flatMap((className) => {
      const match = className.match(/^abcjs-mm(\d+)$/);
      return match ? [Number(match[1])] : [];
    })
  ));
  return indexes.length > 0 ? Math.max(...indexes) + 1 : 0;
}

export function resolveClickedMeasure(abcElem, classes, analysis, mapping) {
  const firstMeasureNumber = typeof mapping === 'number' ? mapping : (mapping?.firstMeasureNumber ?? 1);
  const mapBar = (barIndex) => (
    mapping && typeof mapping === 'object' && Array.isArray(mapping.barToMeasure)
      ? (mapping.barToMeasure[barIndex] ?? (barIndex + firstMeasureNumber))
      : (barIndex + firstMeasureNumber)
  );
  const classList = typeof classes === 'string' ? classes.split(/\s+/) : [];
  for (const className of classList) {
    const match = className.match(/^abcjs-mm(\d+)$/);
    if (match) return mapBar(Number(match[1]));
  }
  if (typeof analysis?.measure === 'number') return mapBar(analysis.measure);
  if (typeof abcElem?.measureNumber === 'number') return mapBar(abcElem.measureNumber);
  return null;
}

export function resolveMeasureFromClientXY(container, clientX, clientY) {
  const hitAreas = container.querySelectorAll('.abcjs-measure-hit-area');
  for (const hitArea of hitAreas) {
    const rect = hitArea.getBoundingClientRect();
    if (
      clientX >= rect.left && clientX <= rect.right
      && clientY >= rect.top && clientY <= rect.bottom
    ) {
      const measure = Number(hitArea.dataset.measure);
      return Number.isFinite(measure) && measure >= 0 ? measure : null;
    }
  }
  return null;
}

function measureFragmentsForBar(notation, bar, cache) {
  if (cache?.has(bar)) return cache.get(bar);
  const systems = new Map();
  for (const element of notation.querySelectorAll(`.abcjs-mm${bar}`)) {
    const svg = element.ownerSVGElement;
    if (!svg || typeof element.getBBox !== 'function') continue;
    if (!systems.has(svg)) systems.set(svg, []);
    systems.get(svg).push(element);
  }
  const fragments = [];
  for (const [svg, elements] of systems) {
    let raw;
    try { raw = measureHighlightBounds(svg, bar, elements); }
    catch { continue; }
    if (!raw || raw.width <= 0 || raw.height <= 0) continue;
    const bounds = clipHighlight(raw, svg.viewBox?.baseVal);
    if (bounds) fragments.push({ svg, bounds });
  }
  cache?.set(bar, fragments);
  return fragments;
}

export function installMeasureHitAreas(notation, mapping, onSelectMeasure) {
  notation.querySelectorAll('.abcjs-measure-hit-area').forEach((element) => element.remove());
  if (!notation.getClientRects().length) return false;
  const measureCount = getRenderedMeasureCount(notation);
  const cache = new Map();
  for (let index = 0; index < measureCount; index += 1) {
    installMeasureHitAreasForBar(notation, index, mapping, onSelectMeasure, cache);
  }
  return true;
}

function installMeasureHitAreasForBar(root, index, mapping, onSelectMeasure, cache) {
  const firstMeasureNumber = typeof mapping === 'number' ? mapping : (mapping?.firstMeasureNumber ?? 1);
  const measure = mapping && typeof mapping === 'object' && Array.isArray(mapping.barToMeasure)
    ? (mapping.barToMeasure[index] ?? (index + firstMeasureNumber))
    : (index + firstMeasureNumber);
  for (const { svg, bounds } of measureFragmentsForBar(root, index, cache)) {
    const padded = clipHighlight(
      { x: bounds.x, y: bounds.y - 12, width: bounds.width, height: bounds.height + 24 },
      svg.viewBox?.baseVal,
    ) ?? bounds;
    const hitArea = svg.ownerDocument.createElementNS(svg.namespaceURI, 'rect');
    hitArea.classList.add('abcjs-measure-hit-area');
    hitArea.dataset.measure = String(measure);
    hitArea.dataset.bar = String(index);
    hitArea.setAttribute('x', String(padded.x));
    hitArea.setAttribute('y', String(padded.y));
    hitArea.setAttribute('width', String(padded.width));
    hitArea.setAttribute('height', String(padded.height));
    hitArea.setAttribute('rx', '6');
    hitArea.setAttribute('fill', 'transparent');
    hitArea.setAttribute('stroke', 'none');
    hitArea.setAttribute('role', 'button');
    hitArea.setAttribute('tabindex', '0');
    hitArea.setAttribute('aria-label', `Select measure ${measure}`);
    hitArea.setAttribute('aria-pressed', 'false');
    const stopPrimaryPointer = (event) => {
      if (event.button === 0) event.stopPropagation();
    };
    hitArea.addEventListener('mousedown', stopPrimaryPointer);
    hitArea.addEventListener('mouseup', stopPrimaryPointer);
    hitArea.addEventListener('click', (event) => {
      event.stopPropagation();
      onSelectMeasure(measure, index, event);
    });
    hitArea.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      event.stopPropagation();
      onSelectMeasure(measure, index, event);
    });
    svg.appendChild(hitArea);
  }
}

export function installChunkMeasureHitAreas(chunkRoot, mapping, onSelectMeasure) {
  chunkRoot.querySelectorAll('.abcjs-measure-hit-area').forEach((element) => element.remove());
  if (!chunkRoot.getClientRects().length) return false;
  const barSet = new Set();
  for (const element of chunkRoot.querySelectorAll('[class*="abcjs-mm"]')) {
    for (const className of element.classList) {
      const match = className.match(/^abcjs-mm(\d+)$/);
      if (match) barSet.add(Number(match[1]));
    }
  }
  const cache = new Map();
  for (const barIndex of barSet) {
    installMeasureHitAreasForBar(chunkRoot, barIndex, mapping, onSelectMeasure, cache);
  }
  return true;
}

export function updateMeasureHitAreaSelection(notation, selectedMeasure) {
  for (const hitArea of notation.querySelectorAll('.abcjs-measure-hit-area')) {
    const measure = Number(hitArea.dataset.measure);
    hitArea.setAttribute('aria-pressed', String(selectedMeasure != null && measure === selectedMeasure));
  }
}

export function createMeasureHighlights(notation, mapping) {
  const cache = new Map();
  let highlighted = null;

  function highlightBars(bars, key) {
    const fragments = bars.flatMap((bar) => measureFragmentsForBar(notation, bar, cache));
    if (key !== highlighted) {
      highlighted = key;
      notation.querySelectorAll('.measure-selected').forEach((node) => node.remove());
      for (const { svg, bounds } of fragments) {
        const outline = svg.ownerDocument.createElementNS(svg.namespaceURI, 'rect');
        outline.classList.add('measure-selected');
        outline.setAttribute('aria-hidden', 'true');
        outline.setAttribute('rx', '2');
        for (const [name, value] of Object.entries(bounds)) outline.setAttribute(name, value);
        svg.prepend(outline);
      }
    }
    return fragments;
  }

  return function renderHighlights(event) {
    if (!notation.getClientRects().length) return [];
    const bar = renderedBar(event);
    const measure = mapping?.barToMeasure[bar];
    const bars = bar === null ? [] : mapping?.measureToBars.get(measure) ?? [bar];
    return highlightBars(bars, measure ?? bar);
  };
}
