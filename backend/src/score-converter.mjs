import { parseMusicXmlForImport } from 'chorale-online-ui/score';
import JSZip from 'jszip';
import { DOMParser } from 'linkedom/worker';
import { SaxesParser } from 'saxes';

export async function extractMusicXmlString(buffer) {
  if (!Buffer.isBuffer(buffer) && !(buffer instanceof Uint8Array)) {
    throw new Error('Unsupported MusicXML input.');
  }
  try {
    const zip = await JSZip.loadAsync(buffer);
    const container = zip.file('META-INF/container.xml');
    if (container) {
      const containerText = await container.async('text');
      const rootPath = new DOMParser().parseFromString(containerText, 'text/xml')
        .getElementsByTagName('rootfile')[0]?.getAttribute('full-path');
      if (rootPath && zip.file(rootPath)) {
        return await zip.file(rootPath).async('text');
      }
    }
    for (const [relativePath, file] of Object.entries(zip.files)) {
      if ((relativePath.endsWith('.xml') || relativePath.endsWith('.musicxml')) && !relativePath.startsWith('META-INF')) {
        return await file.async('text');
      }
    }
  } catch {
    // Fall back to treating the buffer as plain uncompressed MusicXML text.
  }
  return Buffer.from(buffer).toString('utf8');
}

export const DEFAULT_ARCHIVE_TEMPO_Q = 'Q:1/4=92';

function ensureAbcHeaders(rawAbc, meta = {}) {
  let abc = rawAbc.trimStart().replace(/\r\n/g, '\n');
  if (!/^X:/m.test(abc)) abc = 'X:1\n' + abc;
  if (meta.title) {
    if (/^T:Title\s*$/m.test(abc)) {
      abc = abc.replace(/^T:Title\s*$/m, `T:${meta.title}`);
    } else if (!/^T:/m.test(abc)) {
      abc = abc.replace(/^X:[^\n]*\n/, (line) => `${line}T:${meta.title}\n`);
    }
  }
  if (!/^C:/m.test(abc) && meta.composer) {
    abc = abc.replace(/^(?:X:[^\n]*\n)(?:T:[^\n]*\n)?/, (prefix) => `${prefix}C:${meta.composer}\n`);
  }
  if (!/^Q:/m.test(abc)) {
    if (/^K:/m.test(abc)) abc = abc.replace(/^K:/m, `${DEFAULT_ARCHIVE_TEMPO_Q}\nK:`);
    else abc = abc.replace(/^(?:[A-Z]:[^\n]*\n)+/, (headers) => `${headers}${DEFAULT_ARCHIVE_TEMPO_Q}\n`);
  }
  if (!/^K:/m.test(abc)) {
    abc = abc.replace(/^(?:[A-Z]:[^\n]*\n)+/, (headers) => `${headers}K:C\n`);
  }
  return abc;
}

// The score converters read the browser DOM from window during synchronous calls.
export function withXmlWindow(window, convert) {
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  try {
    Object.defineProperty(globalThis, 'window', { value: window, configurable: true });
    return convert();
  } finally {
    if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow);
    else delete globalThis.window;
  }
}

export async function musicXmlToAbc(buffer, meta = {}) {
  const xmlContent = await extractMusicXmlString(buffer);
  new SaxesParser({ xmlns: true }).write(xmlContent).close();
  const root = new DOMParser().parseFromString(xmlContent, 'text/xml').documentElement;
  if (!['score-partwise', 'score-timewise'].includes(root?.localName)) {
    throw new Error('Expected a MusicXML score document.');
  }
  const { abc } = withXmlWindow({ DOMParser }, () => parseMusicXmlForImport(xmlContent, { cache: false }));
  return ensureAbcHeaders(abc, meta);
}
