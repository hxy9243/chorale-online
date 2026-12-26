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

export function createMeasureHighlights(notation, mapping) {
  const cache = new Map();
  let highlighted = null;

  function measureFragments(bar) {
    if (cache.has(bar)) return cache.get(bar);
    const systems = new Map();
    for (const element of notation.querySelectorAll(`.abcjs-mm${bar}`)) {
      const svg = element.ownerSVGElement;
      if (!svg || typeof element.getBBox !== 'function') continue;
      if (!systems.has(svg)) systems.set(svg, []);
      systems.get(svg).push(element);
    }
    const fragments = [];
    for (const [svg, elements] of systems) {
      const bounds = clipHighlight(measureHighlightBounds(svg, bar, elements), svg.viewBox.baseVal);
      if (bounds) fragments.push({ svg, bounds });
    }
    cache.set(bar, fragments);
    return fragments;
  }

  return function renderHighlights(event) {
    if (!notation.getClientRects().length) return [];
    const bar = renderedBar(event);
    const measure = mapping?.barToMeasure[bar];
    const bars = bar === null ? [] : mapping?.measureToBars.get(measure) ?? [bar];
    const fragments = bars.flatMap(measureFragments);
    const key = measure ?? bar;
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
  };
}
