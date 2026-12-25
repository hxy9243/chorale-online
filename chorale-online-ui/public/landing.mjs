import { getResource } from './preview.mjs';

export function initLanding(loadScore, scoreUrl) {
  const form = document.getElementById('landingSearchForm');
  const input = document.getElementById('landingSearch');
  const heading = document.getElementById('landingCollectionTitle');
  const shuffle = document.getElementById('shuffleScores');
  const status = document.getElementById('landingStatus');
  const list = document.getElementById('landingScores');
  const template = document.getElementById('scoreCard');
  const thumbnails = new Map();
  let discovery;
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

  function renderCards(scores) {
    const cards = scores.map((score) => {
      const card = template.content.cloneNode(true);
      const link = card.querySelector('a');
      link.href = scoreUrl(score.id);
      card.querySelector('.score-card-title').textContent = score.title;
      card.querySelector('.score-card-composer').textContent = [score.composer, score.work].filter(Boolean).join(' · ');
      renderThumbnail(score.id, card.querySelector('.score-thumbnail'));
      return card;
    });
    list.replaceChildren(...cards);
  }

  function show(shuffling = false, debounce = false) {
    clearTimeout(pending);
    const token = ++request;
    const query = input.value.trim();
    heading.textContent = query ? 'Search results' : 'Discover scores';
    shuffle.hidden = Boolean(query);
    if (!query && discovery && !shuffling) {
      renderCards(discovery);
      status.textContent = discovery.length ? '' : 'No scores are available.';
      return;
    }
    if (!shuffling) list.replaceChildren();
    status.textContent = query ? 'Searching…' : 'Loading scores…';
    const path = query ? '/api/search?' + new URLSearchParams({ q: query }) : '/api/discovery';
    const load = async () => {
      try {
        const response = await getResource(path);
        if (!response.ok) throw new Error('Catalog unavailable');
        const { results } = await response.json();
        if (token !== request) return;
        if (!query) {
          if (shuffling && results.length > 1 && results.length === discovery?.length
            && results.every(({ id }, i) => id === discovery[i].id)) results.push(results.shift());
          discovery = results;
        }
        renderCards(results);
        if (!results.length) status.textContent = query ? 'No scores match your search.' : 'No scores are available.';
        else if (query) status.textContent = results.length === 1 ? '1 score found' : `${results.length} scores found`;
        else status.textContent = '';
      } catch {
        if (token === request) status.textContent = 'Could not load scores. Try again.';
      }
    };
    if (query && debounce) pending = setTimeout(load, 160);
    else load();
  }

  form.addEventListener('submit', (event) => { event.preventDefault(); show(); });
  input.addEventListener('input', () => show(false, true));
  shuffle.addEventListener('click', () => show(true));
  return () => show();
}
