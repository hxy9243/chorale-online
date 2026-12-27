import { clampPage } from './catalog.mjs';
import { collections } from './collections.mjs';

export const facets = { instrument: 'Instrument', composer: 'Composer', form: 'Genre & form', era: 'Era' };
export const facetKeys = Object.keys(facets);
export const browsePageSize = 25;
export const optionLimit = 80;

export const instrumentAliases = {
  'acoustic grand piano': 'Piano', 'grand piano': 'Piano', pianoforte: 'Piano', klavier: 'Piano',
  'グランドピアノ': 'Piano', '鋼琴': 'Piano', violoncello: 'Cello', violoncelle: 'Cello',
  violonchelo: 'Cello', viool: 'Violin', violín: 'Violin',
};
export const formWords = {
  nocturne: 'Nocturne', prelude: 'Prelude', prélude: 'Prelude', fugue: 'Fugue',
  invention: 'Invention', sonata: 'Sonata', sonate: 'Sonata', concerto: 'Concerto',
  symphony: 'Symphony', etude: 'Étude', étude: 'Étude', waltz: 'Waltz', valse: 'Waltz',
  mazurka: 'Mazurka', polonaise: 'Polonaise', ballade: 'Ballade', suite: 'Suite', aria: 'Aria',
  chorale: 'Chorale', bagatelle: 'Bagatelle', rondo: 'Rondo', serenade: 'Serenade',
  gavotte: 'Gavotte', chaconne: 'Chaconne', arabesque: 'Arabesque', minuet: 'Minuet',
};
export const reviewedForms = Object.fromEntries(collections.flatMap(({ pieces }) =>
  pieces.filter(({ score }) => score).map(({ score, form }) => [score, form])));
export const archiveForms = Object.fromEntries(collections.flatMap(({ pieces }) =>
  pieces.filter(({ openmusic }) => openmusic).map(({ openmusic, form }) => [openmusic, form])));

export function browseParams(params) {
  return {
    query: (params.get('q') ?? '').trim().slice(0, 220),
    page: clampPage(params.get('page')),
    selected: Object.fromEntries(facetKeys.map((key) => [key, [...new Set(params.getAll(key)
      .map((value) => value.trim()).filter((value) => value && value.length <= 150))].slice(0, 12)])),
  };
}

const fold = (value) => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
  .replace(/(?<=\p{L})(?=\d)|(?<=\d)(?=\p{L})/gu, ' ')
  .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const parts = (value, separator) => (value ?? '').split(separator).map((part) => part.trim()).filter(Boolean);
const lookup = (labels, value) => Object.hasOwn(labels, value) ? labels[value] : undefined;

function scoreFacets(score) {
  const title = [score.title, score.movement_title].filter(Boolean).join(' ').toLowerCase();
  const form = lookup(reviewedForms, score.id) ?? lookup(archiveForms, score.id) ?? (score.id === 'petzold-anh114' ? 'Minuet' : null)
    ?? (title.match(/\p{L}+/gu) ?? []).map((word) => lookup(formWords, word)).find(Boolean);
  const instrumentParts = parts(score.instrument ?? score.instruments, /[;,]/);
  const instruments = [...new Set(instrumentParts.map((value) => {
    const lower = value.toLowerCase();
    return lookup(instrumentAliases, lower) ?? (lower === 'piano' ? 'Piano' : value);
  }))];
  if (instrumentParts.length === 1 && instruments[0] === 'Piano') instruments.push('Solo piano');
  return {
    instrument: instruments,
    composer: parts(score.composer, '\0'),
    form: form ? [form] : [],
    era: parts(score.period ?? score.era, /[;/]/),
  };
}

export function browseRecords(records, params, alreadyMatched = false) {
  const { query, page, selected } = browseParams(params);
  const terms = fold(query).split(' ').filter(Boolean);
  const options = Object.fromEntries(facetKeys.map((key) => [key, new Map()]));
  const offset = (page - 1) * browsePageSize;
  const results = [];
  let matches = 0;
  for (const score of records) {
    if (score.license_conflict === 'true') continue;
    if (!alreadyMatched && terms.length) {
      const text = fold([score.title, score.composer, score.work, score.collection, score.instrument,
        score.instruments, score.period, score.era, score.musical_key].join(' '));
      if (!terms.every((term) => text.includes(term))) continue;
    }
    const values = scoreFacets(score);
    const missed = facetKeys.filter((key) => selected[key].length && !values[key].some((value) =>
      selected[key].some((selection) => selection.toLowerCase() === value.toLowerCase())));
    if (!missed.length) {
      if (matches >= offset && results.length < browsePageSize) results.push({ ...score, form: values.form[0] });
      matches++;
    }
    if (missed.length > 1) continue;
    for (const key of missed.length ? missed : facetKeys) {
      for (const value of values[key]) options[key].set(value, (options[key].get(value) ?? 0) + 1);
    }
  }
  return {
    page, results, matches,
    facets: Object.fromEntries(facetKeys.map((key) => [key, [...options[key]]
      .map(([label, count]) => ({ label, count }))
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label)).slice(0, optionLimit)])),
  };
}

export function discoveryResponse(catalog, params, archive = null) {
  const { page } = browseParams(params);
  const reviewedParams = new URLSearchParams(params);
  if (archive?.info) reviewedParams.delete('page');
  const reviewed = browseRecords(catalog.map(({ annotations, edition, source, sourceName, ...entry }) => entry), reviewedParams);
  if (!archive?.info) return { source: 'curated', info: null, ...reviewed };
  const options = Object.fromEntries(facetKeys.map((key) => {
    const merged = new Map();
    for (const { label, count } of [...(archive.facets?.[key] ?? []), ...reviewed.facets[key]]) {
      const value = label.toLowerCase();
      if (merged.has(value)) merged.get(value).count += count;
      else merged.set(value, { label, count });
    }
    return [key, [...merged.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))];
  }));
  return { source: 'archive', ...archive, page, facets: options,
    results: archive.results.map((record) => ({ available: false, ...record })),
    reviewed: page === 1 ? reviewed.results : [], reviewedMatches: reviewed.matches };
}
