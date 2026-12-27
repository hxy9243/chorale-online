import { prepareAbcForEngraving } from './vendor/chorale-score.mjs';

const MAX_CONCURRENT_FETCHES = 3;
const MAX_THUMBNAIL_BARS = 3;
const MAX_THUMBNAIL_VOICES = 2;
const DEFAULT_RETRY_DELAY_MS = 2500;
const MAX_RETRY_DELAY_MS = 10_000;

const abcCache = new Map();
const inflightCache = new Map();
const queue = [];
let activeFetches = 0;
let cooldownUntil = 0;
let cooldownTimer = null;
let sharedObserver = null;

const engravingOptions = {
  hideSyntheticTupletRests: true,
};

function takeOpeningBars(body, maxBars) {
  const cleaned = body
    .replace(/"[\^_<>@][^"]*"/g, '')
    .replace(/\$+/g, ' ')
    .replace(/%\d+/g, '')
    .replace(/!([^!\s]+)!/g, '')
    .trim();
  if (!cleaned) return '';
  const bars = [];
  let current = '';
  let inQuote = false;
  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (ch === '"') {
      inQuote = !inQuote;
      current += ch;
      continue;
    }
    if (!inQuote && ch === '|') {
      let bar = '|';
      while (i + 1 < cleaned.length && /[\]|:]/.test(cleaned[i + 1])) {
        bar += cleaned[++i];
      }
      const trimmed = current.trim();
      if (trimmed) bars.push(trimmed + ' ' + bar);
      current = '';
      if (bars.length >= maxBars) break;
      continue;
    }
    current += ch;
  }
  if (bars.length < maxBars && current.trim()) bars.push(current.trim());
  return bars.join(' ').trim();
}

export function extractThumbnailAbc(raw, maxBars = MAX_THUMBNAIL_BARS) {
  if (typeof raw !== 'string' || !raw.trim()) return '';
  const lines = raw.replace(/\r\n?/g, '\n').split('\n');
  const headers = [];
  const voiceDefs = [];
  const voiceBodies = new Map();
  let defaultBody = '';
  let currentVoice = null;
  let inBody = false;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('%')) {
      if (!inBody && /^%%(?:score|staves)\b/i.test(line)) headers.push(line);
      continue;
    }
    if (/^[TOCNWwS]:/i.test(line) && !/^[MKLQ]:/i.test(line)) continue;
    if (/^I:linebreak\b/i.test(line)) continue;
    if (/^X:/i.test(line)) {
      if (!headers.some((h) => /^X:/i.test(h))) headers.push(line);
      continue;
    }
    if (/^[MLQ]:/i.test(line) && !inBody) {
      headers.push(line);
      continue;
    }
    if (/^K:/i.test(line) && !inBody) {
      headers.push(line);
      inBody = true;
      continue;
    }
    if (/^V:/i.test(line)) {
      const id = line.slice(2).trim().split(/\s+/)[0];
      if (!inBody) {
        voiceDefs.push(line);
      } else {
        currentVoice = id;
        if (!voiceBodies.has(id)) voiceBodies.set(id, []);
      }
      continue;
    }
    if (!inBody) continue;
    const inlineVoice = line.match(/^\[V:([^\]]+)\]\s*(.*)$/);
    if (inlineVoice) {
      const id = inlineVoice[1].trim().split(/\s+/)[0];
      if (!voiceBodies.has(id)) voiceBodies.set(id, []);
      if (inlineVoice[2].trim()) voiceBodies.get(id).push(inlineVoice[2].trim());
      continue;
    }
    if (currentVoice) {
      voiceBodies.get(currentVoice).push(line);
    } else {
      defaultBody += (defaultBody ? ' ' : '') + line;
    }
  }

  if (!headers.some((h) => /^X:/i.test(h))) headers.unshift('X:1');
  if (!headers.some((h) => /^K:/i.test(h))) return '';

  // For multi-voice scores, limit to the first two voices for a crisp, legible thumbnail.
  if (voiceBodies.size > 0) {
    const selected = [...voiceBodies.entries()]
      .map(([id, parts]) => [id, takeOpeningBars(parts.join(' '), maxBars)])
      .filter(([, excerpt]) => Boolean(excerpt))
      .slice(0, MAX_THUMBNAIL_VOICES);
    if (!selected.length) return '';
    const keepIds = new Set(selected.map(([id]) => id));
    const filteredHeaders = headers.filter((h) => !/^%%(?:score|staves)\b/i.test(h));
    const filteredDefs = voiceDefs
      .filter((def) => keepIds.has(def.slice(2).trim().split(/\s+/)[0]))
      .map((def) => def.replace(/\s+(?:nm|name|snm|subname)="[^"]*"/g, ''));
    const bodyLines = selected.map(([id, excerpt]) => `[V:${id}] ${excerpt}`);
    return [...filteredHeaders, ...filteredDefs, ...bodyLines].join('\n');
  }

  const excerpt = takeOpeningBars(defaultBody, maxBars);
  if (!excerpt) return '';
  return [...headers, excerpt].join('\n');
}

export function thumbnailUrlFor({ scoreId, archiveId, available } = {}) {
  if (scoreId) return `/scores/${encodeURIComponent(scoreId)}.abc`;
  if (archiveId && available !== false) return `/api/archive/${encodeURIComponent(archiveId)}/abc`;
  return null;
}

function makeFallbackSvg() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 120 46');
  svg.setAttribute('class', 'score-thumb-fallback');
  svg.setAttribute('aria-hidden', 'true');
  for (let i = 0; i < 5; i++) {
    const line = document.createElementNS(ns, 'line');
    line.setAttribute('x1', '8');
    line.setAttribute('x2', '112');
    line.setAttribute('y1', String(11 + i * 6));
    line.setAttribute('y2', String(11 + i * 6));
    line.setAttribute('stroke', 'currentColor');
    line.setAttribute('stroke-width', '1');
    svg.append(line);
  }
  const clef = document.createElementNS(ns, 'text');
  clef.setAttribute('x', '13');
  clef.setAttribute('y', '31');
  clef.setAttribute('font-size', '22');
  clef.setAttribute('fill', 'currentColor');
  clef.textContent = '𝄞';
  svg.append(clef);
  return svg;
}

function renderInto(container, rawAbc) {
  if (!container.isConnected && !container.dataset?.thumbForce) return;
  const excerpt = extractThumbnailAbc(rawAbc);
  if (!excerpt || typeof window === 'undefined' || !window.ABCJS?.renderAbc) {
    container.dataset.thumbState = 'unavailable';
    container.replaceChildren(makeFallbackSvg());
    return;
  }
  const host = document.createElement('div');
  host.className = 'score-thumb-svg';
  container.replaceChildren(host);
  try {
    let prepared = excerpt;
    try {
      prepared = prepareAbcForEngraving(excerpt, engravingOptions);
    } catch {
      prepared = excerpt;
    }
    const tunes = window.ABCJS.renderAbc(host, prepared, {
      staffwidth: 220,
      paddingtop: 2,
      paddingbottom: 2,
      paddingleft: 2,
      paddingright: 2,
      scale: 0.65,
      responsive: 'resize',
      foregroundColor: '#29221b',
    });
    const svg = host.querySelector('svg');
    if (tunes?.length && svg) {
      svg.setAttribute('aria-hidden', 'true');
      container.dataset.thumbState = 'ready';
      return;
    }
  } catch {
    // Fall through to graceful unavailable staff icon.
  }
  container.dataset.thumbState = 'unavailable';
  container.replaceChildren(makeFallbackSvg());
}

function scheduleDrain() {
  if (cooldownTimer) return;
  const delay = cooldownUntil - Date.now();
  if (delay > 0) {
    cooldownTimer = setTimeout(() => {
      cooldownTimer = null;
      drainQueue();
    }, delay);
    return;
  }
  drainQueue();
}

function drainQueue() {
  while (activeFetches < MAX_CONCURRENT_FETCHES && queue.length > 0) {
    if (Date.now() < cooldownUntil) {
      scheduleDrain();
      return;
    }
    const job = queue.shift();
    if (!job.container.isConnected) continue;
    activeFetches++;
    fetchAbcWithCache(job.url, job.getResource)
      .then((abc) => {
        if (abc) renderInto(job.container, abc);
        else {
          job.container.dataset.thumbState = 'unavailable';
          job.container.replaceChildren(makeFallbackSvg());
        }
      })
      .finally(() => {
        activeFetches--;
        scheduleDrain();
      });
  }
}

function fetchAbcWithCache(url, getResource) {
  if (abcCache.has(url)) return Promise.resolve(abcCache.get(url));
  if (inflightCache.has(url)) return inflightCache.get(url);
  const fetcher = getResource ?? ((path) => fetch(path));
  const promise = Promise.resolve()
    .then(() => fetcher(url))
    .then(async (response) => {
      if (response.status === 429) {
        const retryHeader = Number(response.headers?.get?.('Retry-After'));
        const retryMs = Number.isFinite(retryHeader) && retryHeader > 0
          ? Math.min(MAX_RETRY_DELAY_MS, retryHeader * 1000)
          : DEFAULT_RETRY_DELAY_MS;
        cooldownUntil = Math.max(cooldownUntil, Date.now() + retryMs);
        return null;
      }
      if (!response.ok) {
        abcCache.set(url, null);
        return null;
      }
      const text = await response.text();
      const value = text && text.trim() ? text : null;
      abcCache.set(url, value);
      return value;
    })
    .catch(() => null)
    .finally(() => {
      inflightCache.delete(url);
    });
  inflightCache.set(url, promise);
  return promise;
}

function getObserver(getResource) {
  if (sharedObserver || typeof IntersectionObserver === 'undefined') return sharedObserver;
  sharedObserver = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      const target = entry.target;
      sharedObserver.unobserve(target);
      const url = target.dataset.thumbUrl;
      if (!url) continue;
      if (abcCache.has(url)) {
        const cached = abcCache.get(url);
        if (cached) renderInto(target, cached);
        else {
          target.dataset.thumbState = 'unavailable';
          target.replaceChildren(makeFallbackSvg());
        }
        continue;
      }
      queue.push({ container: target, url, getResource });
    }
    scheduleDrain();
  }, { rootMargin: '400px 0px' });
  return sharedObserver;
}

export function createScoreThumbnail({ scoreId, archiveId, available, eager = false, getResource } = {}) {
  const frame = document.createElement('div');
  frame.className = 'score-thumb';
  frame.setAttribute('aria-hidden', 'true');
  const url = thumbnailUrlFor({ scoreId, archiveId, available });
  if (!url) {
    frame.dataset.thumbState = 'unavailable';
    frame.append(makeFallbackSvg());
    return frame;
  }
  frame.dataset.thumbUrl = url;
  if (abcCache.has(url)) {
    const cached = abcCache.get(url);
    if (cached) {
      frame.dataset.thumbForce = '1';
      renderInto(frame, cached);
      delete frame.dataset.thumbForce;
    } else {
      frame.dataset.thumbState = 'unavailable';
      frame.append(makeFallbackSvg());
    }
    return frame;
  }
  frame.dataset.thumbState = 'loading';
  if (eager) {
    queue.push({ container: frame, url, getResource });
    queueMicrotask(scheduleDrain);
    return frame;
  }
  const observer = getObserver(getResource);
  if (observer) {
    observer.observe(frame);
  } else {
    queue.push({ container: frame, url, getResource });
    queueMicrotask(scheduleDrain);
  }
  return frame;
}

export function clearThumbnailCache() {
  abcCache.clear();
  inflightCache.clear();
  queue.length = 0;
  cooldownUntil = 0;
  if (cooldownTimer) {
    clearTimeout(cooldownTimer);
    cooldownTimer = null;
  }
}
