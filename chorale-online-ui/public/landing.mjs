import { getResource } from './preview.mjs';

export function initLanding(loadScore, scoreUrl, archiveUrl = scoreUrl) {
  const form = document.getElementById('landingSearchForm');
  const input = document.getElementById('landingSearch');
  const heading = document.getElementById('landingCollectionTitle');
  const shuffle = document.getElementById('shuffleScores');
  const status = document.getElementById('landingStatus');
  const list = document.getElementById('landingScores');
  const pagination = document.getElementById('landingPagination');
  const prevPage = document.getElementById('landingPrevPage');
  const nextPage = document.getElementById('landingNextPage');
  const pageLabel = document.getElementById('landingPageLabel');
  const template = document.getElementById('scoreCard');
  const thumbnails = new Map();
  let discovery;
  let discoverySource = 'curated';
  let currentPage = 1;
  let totalPages = 1;
  let pending;
  let request = 0;

  async function renderThumbnail(id, target) {
    try {
      if (!thumbnails.has(id)) {
        const preview = loadScore(id).then((abc) => {
          const container = document.createElement('div');
          container.className = 'score-thumbnail-engraving';
          container.setAttribute('aria-hidden', 'true');
          const music = abc.replace(/^[TCON]:[^\n]*\n/gm, '');
          // abcjs measures SVG elements in the document to size each system.
          document.body.append(container);
          try {
            window.ABCJS.renderAbc(container, music, {
              add_classes: true, oneSvgPerLine: true, printTempo: false,
              staffwidth: 560, paddingtop: 3, paddingbottom: 3, paddingleft: 2, paddingright: 2,
            });
            const systems = [...container.querySelectorAll('svg')].filter((svg) => svg.querySelector('.abcjs-staff'));
            if (!systems.length) throw new Error('No notation to preview');
            return systems.slice(0, 2);
          } finally { container.remove(); }
        });
        thumbnails.set(id, preview);
      }
      const systems = await thumbnails.get(id);
      target.replaceChildren(...systems.map((svg) => svg.cloneNode(true)));
    } catch {
      thumbnails.delete(id);
      const message = document.createElement('span');
      message.className = 'score-thumbnail-unavailable';
      message.textContent = 'Preview unavailable';
      target.replaceChildren(message);
    }
  }

  function renderArchiveThumbnail(score, target) {
    const wrap = document.createElement('div');
    wrap.className = 'score-thumbnail-archive';
    const label = document.createElement('span');
    label.className = 'score-thumbnail-eyebrow';
    label.textContent = [score.era, score.year].filter(Boolean).join(' · ') || 'Archive record';
    wrap.append(label);
    const primary = [
      score.opus && 'Op. ' + score.opus + (score.work_number ? ' No. ' + score.work_number : ''),
      score.musical_key,
    ].filter(Boolean).join(' · ');
    if (primary) {
      const meta = document.createElement('strong');
      meta.textContent = primary;
      wrap.append(meta);
    }
    if (score.instruments) {
      const inst = document.createElement('span');
      inst.className = 'score-thumbnail-detail';
      inst.textContent = score.instruments;
      wrap.append(inst);
    }
    target.replaceChildren(wrap);
  }

  function renderCards(scores, isArchive) {
    const cards = scores.map((score) => {
      const card = template.content.cloneNode(true);
      const link = card.querySelector('a');
      link.href = isArchive ? archiveUrl(score.id) : scoreUrl(score.id);
      card.querySelector('.score-card-title').textContent = score.title;
      const subtitle = isArchive
        ? [score.composer, score.musical_key, score.instruments].filter(Boolean).join(' · ') || 'Catalog record'
        : [score.composer, score.work].filter(Boolean).join(' · ');
      card.querySelector('.score-card-composer').textContent = subtitle;
      const thumb = card.querySelector('.score-thumbnail');
      if (isArchive) renderArchiveThumbnail(score, thumb);
      else renderThumbnail(score.id, thumb);
      return card;
    });
    list.replaceChildren(...cards);
  }

  function updatePagination(visible, page, pages) {
    currentPage = page;
    totalPages = pages;
    pagination.hidden = !visible || pages <= 1;
    pageLabel.textContent = page + ' / ' + pages.toLocaleString();
    prevPage.disabled = page <= 1;
    nextPage.disabled = page >= pages;
  }

  function show(shuffling = false, debounce = false, page = 1) {
    clearTimeout(pending);
    const token = ++request;
    const query = input.value.trim();
    heading.textContent = query ? 'Search results' : 'Discover scores';
    shuffle.hidden = Boolean(query);
    if (!query && discovery && !shuffling) {
      renderCards(discovery, discoverySource === 'archive');
      updatePagination(false, 1, 1);
      status.textContent = discovery.length ? '' : 'No scores are available.';
      return;
    }
    if (!shuffling) list.replaceChildren();
    if (!query) updatePagination(false, 1, 1);
    status.textContent = query ? 'Searching…' : 'Loading scores…';
    const path = query
      ? '/api/search?' + new URLSearchParams({ q: query, page })
      : shuffling ? '/api/archive/shuffle' : '/api/discovery';
    const load = async () => {
      try {
        const response = await getResource(path);
        if (!response.ok) throw new Error('Catalog unavailable');
        const data = await response.json();
        if (token !== request) return;
        const results = data.results ?? [];
        const isArchive = data.source === 'archive';
        if (!query) {
          if (shuffling && results.length > 1 && results.length === discovery?.length
            && results.every(({ id }, i) => id === discovery[i].id)) results.push(results.shift());
          discovery = results;
          discoverySource = isArchive ? 'archive' : 'curated';
        }
        renderCards(results, isArchive);
        const matches = data.matches ?? results.length;
        const pages = Math.max(1, Math.ceil(matches / 25));
        updatePagination(Boolean(query), data.page ?? page, pages);
        if (!results.length) status.textContent = query ? 'No scores match your search.' : 'No scores are available.';
        else if (query) {
          const countText = matches === 1 ? '1 score found'
            : matches > results.length ? `Showing ${results.length} of ${matches.toLocaleString()} scores`
            : `${matches.toLocaleString()} scores found`;
          status.textContent = data.keyFallback
            ? `No exact key match — showing the same note name and mode. ${countText}.`
            : countText;
        } else status.textContent = '';
      } catch {
        if (token === request) {
          updatePagination(false, 1, 1);
          status.textContent = 'Could not load scores. Try again.';
        }
      }
    };
    if (query && debounce) pending = setTimeout(load, 160);
    else load();
  }

  form.addEventListener('submit', (event) => { event.preventDefault(); show(false, false, 1); });
  input.addEventListener('input', () => show(false, true, 1));
  shuffle.addEventListener('click', () => show(true));
  prevPage.addEventListener('click', () => { if (currentPage > 1) show(false, false, currentPage - 1); });
  nextPage.addEventListener('click', () => { if (currentPage < totalPages) show(false, false, currentPage + 1); });
  return () => show();
}
