import { abc2xml } from './vendor/abc-utils.mjs';

export function exportMusicXml(abc, title, provenance, Parser = DOMParser, Serializer = XMLSerializer) {
  const { xml } = abc2xml(abc, { fallbackTitle: title ?? 'Score' });
  const parsed = new Parser().parseFromString(xml, 'application/xml');
  const root = parsed.documentElement;
  if (root?.localName !== 'score-partwise' || !root.getElementsByTagName('pitch').length) {
    throw new Error('The ABC notation could not be converted to a MusicXML score.');
  }
  if (provenance) {
    let identification = root.getElementsByTagName('identification')[0];
    if (!identification) {
      identification = parsed.createElement('identification');
      const following = Array.from(root.childNodes).find((node) => ['defaults', 'credit', 'part-list'].includes(node.localName));
      root.insertBefore(identification, following ?? null);
    }
    const source = parsed.createElement('source');
    source.textContent = provenance.edition + ' | ' + provenance.source;
    const existingSource = identification.getElementsByTagName('source')[0];
    if (existingSource) identification.replaceChild(source, existingSource);
    else {
      const following = Array.from(identification.childNodes).find((node) => ['relation', 'miscellaneous'].includes(node.localName));
      identification.insertBefore(source, following ?? null);
    }
  }
  return new Serializer().serializeToString(parsed);
}
