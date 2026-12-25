const keyPattern = /(?<![\p{L}\p{N}])([a-g])([#♯♭b]|[ -]?(?:sharp|flat))?\s*(major|maj|minor|min)\b/giu;
const opusPattern = /(?<![\p{L}\p{N}])op(?:us)?\.?\s*(\d+(?:[a-z](?![\p{L}\p{N}]))?)(?=\b|no\.?\s*\d)(?:[\s,.:]*(?:no\.?|number|nº|n°)\s*(\d+[a-z]?)\b|\s*[-–/]\s*(\d+[a-z]?)\b)?/giu;
const numberPattern = /(?<![\p{L}\p{N}])(?:no\.?|number|nº|n°)\s*(\d+[a-z]?)\b/giu;
const catalogPattern = /(?<![\p{L}\p{N}])(bwv(?:\s+anh\.?)?|kv?|hob\.?|rv|hwv|d)\.?\s*(\d+[a-z]?)\b/giu;

const fold = (text) => text.normalize('NFKD').toLowerCase().replace(/\p{M}/gu, '');
const words = (text) => fold(text).match(/[\p{L}\p{N}]+/gu) ?? [];
const serial = (value) => value.toLowerCase().replace(/^0+(?=\d)/, '');

function keyParts(note, accidental = '', mode) {
  const step = note.toLowerCase();
  const sign = accidental.trim().replace(/^-/, '').toLowerCase();
  const suffix = ['b', '♭', 'flat'].includes(sign) ? 'flat' : sign ? 'sharp' : '';
  const quality = mode.toLowerCase().startsWith('maj') ? 'major' : 'minor';
  return {
    exact: `key${step}${suffix}${quality}`,
    relaxed: `keystep${step}${quality}`,
    label: step.toUpperCase() + (suffix ? '-' + suffix : '') + ' ' + quality,
  };
}

export function musicalTerms(text) {
  const fixed = [];
  const keys = [];
  let opus = '';
  let workNumber = '';
  const plain = text
    .replace(keyPattern, (_, ...parts) => { keys.push(keyParts(...parts.slice(0, 3))); return ' '; })
    .replace(opusPattern, (_, value, number, dashedNumber) => {
      const op = serial(value);
      const no = number || dashedNumber;
      opus ||= op;
      fixed.push('opus' + op);
      if (no) {
        workNumber ||= serial(no);
        fixed.push('number' + serial(no), 'opus' + op + 'no' + serial(no));
      }
      return ' ';
    })
    .replace(numberPattern, (_, value) => {
      workNumber ||= serial(value);
      fixed.push('number' + serial(value));
      return ' ';
    })
    .replace(catalogPattern, (_, name, value) => {
      const prefix = name.toLowerCase().replace(/[\s.]/g, '').replace(/^kv$/, 'k');
      fixed.push(prefix + serial(value));
      return ' ';
    });
  return { words: words(plain), fixed, keys, opus, workNumber };
}

export function indexMusic(record) {
  const title = musicalTerms([record.title, record.movement_title, record.opus && `Op. ${record.opus}`,
    record.work_number && `No. ${record.work_number}`].filter(Boolean).join(' '));
  const keyFields = record.musical_key.split(/\s*;\s*/).filter(Boolean).map((value) => {
    const bare = value.match(/^([a-g])([b#♭♯])?$/i);
    return bare ? bare[1] + (bare[2] ?? '') + ' major' : value;
  });
  const keys = keyFields.map((value) => musicalTerms(value).keys[0]);
  const indexedKeys = title.keys.length ? title.keys : keys.filter(Boolean);
  const musicalKey = title.keys.map(({ label }) => label).join('; ')
    || keyFields.map((value, index) => keys[index]?.label ?? value).join('; ');
  const composer = words(record.composer);
  // Source titles often repeat their composer as a prefix.
  const firstTitleWord = title.words.findIndex((word) => !composer.includes(word));
  const titleWords = title.words.slice(firstTitleWord < 0 ? title.words.length : firstTitleWord);
  const tokens = [...titleWords, ...new Set(title.fixed), ...new Set(indexedKeys.flatMap(({ exact, relaxed }) => [exact, relaxed])),
    ...composer, ...words([record.arranger, record.instruments, record.year, record.era, record.time_signatures].join(' '))];
  return { ...record, musical_key: musicalKey, opus: title.opus, work_number: title.workNumber, search_text: tokens.join(' ') };
}
