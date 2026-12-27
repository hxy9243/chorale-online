import {
  beginPanelResize, createPaneTabDrag, paneLayoutAfterSnap, paneSnapLabel, PANE_SNAP_TARGETS, SPLIT_SNAP_GRID,
} from './vendor/chorale-workspace/workspace.mjs';

const dividerSize = 14;

function paneGrid(names, layout) {
  if (layout === 'split-left' || layout === 'split-right') {
    const [first, second, tall] = names;
    const side = layout === 'split-left' ? 1 : 3;
    const otherSide = side === 1 ? 3 : 1;
    return {
      spots: [[first, 1, side], [second, 3, side], [tall, '1 / 4', otherSide]],
      rows: [first, second],
      columns: side === 1 ? [first, tall] : [tall, first],
      stackedColumn: side,
    };
  }
  const rows = layout === 'rows';
  return {
    spots: names.map((name, index) => [name, rows ? 2 * index + 1 : 1, rows ? 1 : 2 * index + 1]),
    rows: rows ? names : names.slice(0, 1),
    columns: rows ? names.slice(0, 1) : names,
  };
}

function minimum(pane, axis) {
  if (axis === 'rows') return pane === 'editor' ? 180 : 200;
  return pane === 'editor' ? 280 : 240;
}

export function createStudioPaneGrid(stage, panes, saveSize) {
  let dividers = [];
  let cancelResize;

  function reset() {
    cancelResize?.();
    cancelResize = undefined;
    dividers.forEach((divider) => divider.remove());
    dividers = [];
    stage.style.gridTemplateRows = '';
    stage.style.gridTemplateColumns = '';
    for (const pane of Object.values(panes)) {
      pane.style.gridRow = '';
      pane.style.gridColumn = '';
    }
  }

  function render(names, preferredLayout, saved) {
    reset();
    const layout = names.length < 2 || (names.length < 3 && preferredLayout.startsWith('split'))
      ? 'rows' : preferredLayout;
    const grid = paneGrid(names, layout);
    for (const [name, row, column] of grid.spots) {
      panes[name].style.gridRow = row;
      panes[name].style.gridColumn = column;
    }
    for (const axis of ['columns', 'rows']) {
      const tracks = grid[axis];
      if (!tracks.length) continue;
      const property = axis === 'rows' ? 'gridTemplateRows' : 'gridTemplateColumns';
      const key = [layout, ...names, axis].join(':');
      const bounds = tracks.map((name) => minimum(name, axis));
      const weights = saved?.[key];
      function apply(next) {
        const useWeights = Array.isArray(next) && next.length === tracks.length
          && next.every((weight) => Number.isFinite(weight) && weight > 0);
        stage.style[property] = tracks.map((name, index) => {
          const weight = useWeights ? `${next[index]}fr`
            : axis === 'rows' && layout === 'rows' && tracks.length === 2 && name === 'editor'
              ? 'min(48dvh, 60%)' : '1fr';
          return `minmax(${tracks.length > 1 ? bounds[index] : 0}px, ${weight})`;
        }).join(` ${dividerSize}px `);
      }
      apply(weights);
      if (tracks.length === 1) continue;
      const isRow = axis === 'rows';
      const dimension = isRow ? 'height' : 'width';
      tracks.slice(1).forEach((_, index) => {
        const separator = stage.ownerDocument.createElement('button');
        separator.type = 'button';
        separator.className = 'chorale-pane-divider studio-pane-divider';
        separator.setAttribute('role', 'separator');
        separator.setAttribute('aria-orientation', isRow ? 'horizontal' : 'vertical');
        separator.setAttribute('aria-label', isRow ? 'Resize pane heights' : 'Resize pane widths');
        separator.setAttribute('aria-valuemin', '0');
        separator.setAttribute('aria-valuemax', '100');
        const dividerTrack = 2 * index + 2;
        separator.style.gridRow = isRow ? dividerTrack : '1 / -1';
        separator.style.gridColumn = isRow ? grid.stackedColumn ?? '1 / -1' : dividerTrack;
        separator.append(stage.ownerDocument.createElement('span'));
        stage.append(separator);
        dividers.push(separator);

        const currentSizes = () => tracks.map((name) => panes[name].getBoundingClientRect()[dimension]);
        function updateAria(sizes) {
          const pair = sizes[index] + sizes[index + 1];
          separator.setAttribute('aria-valuenow', String(pair > 0 ? Math.round(sizes[index] / pair * 100) : 50));
        }
        updateAria(currentSizes());
        function gesture() {
          const sizes = currentSizes();
          const first = sizes[index];
          const total = first + sizes[index + 1];
          const clamp = (size) => Math.min(Math.max(bounds[index], size), Math.max(bounds[index], total - bounds[index + 1]));
          return {
            size: first, clamp,
            onResize(size) {
              sizes[index] = size;
              sizes[index + 1] = total - size;
              if (sizes[index + 1] <= 0) return;
              apply(sizes);
              updateAria(sizes);
            },
            onFinish() { saveSize(key, sizes); },
          };
        }
        separator.addEventListener('pointerdown', (event) => {
          cancelResize?.();
          cancelResize = beginPanelResize(event, separator, { direction: isRow ? 'bottom' : 'right', ...gesture() });
        });
        separator.addEventListener('keydown', (event) => {
          const keys = isRow ? ['ArrowUp', 'ArrowDown'] : ['ArrowLeft', 'ArrowRight'];
          if (!keys.includes(event.key)) return;
          event.preventDefault();
          const { size, clamp, onResize, onFinish } = gesture();
          onResize(clamp(size + (event.key === keys[0] ? -16 : 16)));
          onFinish();
        });
      });
    }
  }

  return { render, reset };
}

export function createStudioTabDrag(stage, overlay, getPaneCount, getOrder, commit) {
  const doc = stage.ownerDocument;
  const map = doc.createElement('div');
  map.className = 'pane-snap-target-map';
  const tracks = SPLIT_SNAP_GRID.map((value) => value + 'fr').join(' ');
  map.style.gridTemplateColumns = tracks;
  map.style.gridTemplateRows = tracks;
  const zones = PANE_SNAP_TARGETS.map(([target, label]) => {
    const zone = doc.createElement('div');
    zone.className = 'pane-snap-zone';
    zone.classList.toggle('is-center', target === null);
    const text = doc.createElement('span');
    text.textContent = label;
    zone.append(text);
    map.append(zone);
    return { target, zone, text, label };
  });
  const indicator = doc.createElement('div');
  const label = doc.createElement('div');
  label.className = 'pane-snap-indicator-content';
  indicator.append(label);
  overlay.append(map, indicator);

  return createPaneTabDrag({
    getShell: () => stage,
    getPaneCount,
    onPreview(pane, target) {
      overlay.hidden = pane === null;
      const split = getPaneCount() === 3;
      map.hidden = !split;
      indicator.hidden = target === null;
      if (target) {
        indicator.className = 'pane-snap-indicator snap-' + target;
        label.textContent = paneSnapLabel(target, split);
      }
      if (split) {
        for (const entry of zones) {
          entry.zone.classList.toggle('is-active', entry.target === target);
          if (entry.target === null) entry.text.textContent = target ? 'Drop at an edge or corner' : entry.label;
        }
      }
    },
    onDrop(pane, target) { commit(paneLayoutAfterSnap(pane, target, getOrder())); },
  });
}
