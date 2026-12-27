export function sourceUrl(value) {
  if (typeof value !== 'string' || value.length > 2048) return;
  try {
    const url = new URL(value);
    if (['http:', 'https:'].includes(url.protocol) && !url.username && !url.password) return url.href;
  } catch { /* A source label may be plain text. */ }
}

function fields(values) {
  return Object.fromEntries(Object.entries(values).filter(([, value]) => typeof value === 'string' && value.trim()));
}

export function editionSource(work) {
  return fields({ name: work.sourceName, url: sourceUrl(work.source), format: 'ABC', edition: work.edition, scope: work.scope });
}

const archives = {
  openmusic: { archive: 'OpenMusic' },
  pdmx: { archive: 'PDMX', archiveUrl: 'https://doi.org/10.5281/zenodo.15571083' },
  'dcml-bach-chorales': { archive: 'DCML Bach Chorales', archiveUrl: 'https://github.com/DCMLab/bach_chorales' },
  'openscore-lieder': { archive: 'OpenScore Lieder', archiveUrl: 'https://github.com/OpenScore/Lieder' },
};

export function archiveSource(record, info, converted = false) {
  const provider = record.source || info?.source;
  const archive = Object.hasOwn(archives, provider) ? archives[provider] : { archive: provider === 'mixed' ? undefined : provider };
  const known = { ...archive, ...record.provenance };
  const attribution = record.attribution;
  return fields({
    name: attribution?.name || known.name,
    url: sourceUrl(attribution?.url) || sourceUrl(known.url),
    format: converted ? 'Compressed MusicXML (.mxl)' : attribution?.format || known.format,
    archive: known.archive,
    archiveUrl: sourceUrl(known.archiveUrl),
    recordId: record.id,
    license: record.license || known.license,
  });
}

export function notationSource(abc, fileName) {
  const label = abc.match(/^S:[ \t]*(.+)$/m)?.[1]?.trim();
  const url = sourceUrl(label);
  return fields({
    name: (url ? '' : label) || (fileName ? 'Local file' : 'Pasted ABC'),
    url,
    format: /\.txt$/i.test(fileName ?? '') ? 'ABC text (.txt)' : 'ABC',
    fileName,
  });
}
