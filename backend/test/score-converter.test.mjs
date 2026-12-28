import assert from 'node:assert/strict';
import test from 'node:test';
import JSZip from 'jszip';
import { DEFAULT_ARCHIVE_TEMPO_Q, musicXmlToAbc } from '../src/score-converter.mjs';

const minimalXml = `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="3.1">
  <part-list>
    <score-part id="P1"><part-name>Piano</part-name></score-part>
  </part-list>
  <part id="P1">
    <measure number="1">
      <attributes>
        <divisions>1</divisions>
        <key><fifths>0</fifths></key>
        <time><beats>4</beats><beat-type>4</beat-type></time>
        <clef><sign>G</sign><line>2</line></clef>
      </attributes>
      <note><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration><type>whole</type></note>
    </measure>
  </part>
</score-partwise>`;

test('musicXmlToAbc extracts compressed MXL and fills missing headers from metadata', async () => {
  const zip = new JSZip();
  zip.file('META-INF/container.xml', '<container><rootfiles><rootfile full-path="score.xml"/></rootfiles></container>');
  zip.file('score.xml', minimalXml);
  const mxl = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });

  const abc = await musicXmlToAbc(mxl, { title: 'Test Tune', composer: 'J. S. Bach' });
  assert.match(abc, /^X:1/m);
  assert.match(abc, /^T:Test Tune/m);
  assert.match(abc, /^C:J\. S\. Bach/m);
  assert.match(abc, /^K:/m);
  assert.match(abc, new RegExp(`^${DEFAULT_ARCHIVE_TEMPO_Q}$`, 'm'));
  assert.match(abc, /C/);
});

test('musicXmlToAbc preserves explicit MusicXML tempo instead of overwriting with default', async () => {
  const withTempo = minimalXml.replace(
    '</attributes>',
    '</attributes><direction><sound tempo="72"/></direction>',
  );
  const abc = await musicXmlToAbc(Buffer.from(withTempo), { title: 'Slow Tune' });
  assert.match(abc, /^Q:1\/4=72$/m);
  assert.doesNotMatch(abc, new RegExp(`^${DEFAULT_ARCHIVE_TEMPO_Q}$`, 'm'));
});

test('musicXmlToAbc rejects malformed XML and non-MusicXML documents', async () => {
  await assert.rejects(musicXmlToAbc(Buffer.from('<not-closed')), /./);
  await assert.rejects(musicXmlToAbc(Buffer.from('<html></html>')), /Expected a MusicXML score/);
});
