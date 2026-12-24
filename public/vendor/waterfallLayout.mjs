const WATERFALL_COLORS = ["#539b92", "#7697b6", "#bf8874", "#8a9585", "#aa8caf", "#ba9d64"];
const isBlackKey = (pitch) => [1, 3, 6, 8, 10].includes(pitch % 12);
const pitchLabel = (pitch) => `${["C", "C\u266F", "D", "D\u266F", "E", "F", "F\u266F", "G", "G\u266F", "A", "A\u266F", "B"][pitch % 12]}${Math.floor(pitch / 12) - 1}`;
function pianoKeys(notes) {
  const pitches = notes.map((note) => note.midiPitch).filter((pitch) => Number.isInteger(pitch) && pitch >= 0 && pitch <= 127);
  const low = pitches.length ? pitches.reduce((min, pitch) => Math.min(min, pitch), 127) : 48;
  const high = pitches.length ? pitches.reduce((max, pitch) => Math.max(max, pitch), 0) : 71;
  let start = Math.floor(low / 12) * 12;
  let end = Math.min(127, Math.floor(high / 12) * 12 + 11);
  while (end - start < 23) {
    if (start >= 12) start -= 12;
    else end = 23;
  }
  const keys = [];
  let whiteIndex = 0;
  for (let pitch = start; pitch <= end; pitch++) {
    const black = isBlackKey(pitch);
    keys.push({ midiPitch: pitch, black, x: black ? whiteIndex - 0.31 : whiteIndex, width: black ? 0.62 : 1 });
    if (!black) whiteIndex++;
  }
  return keys;
}
function indexNoteWindow(notes) {
  const sorted = [...notes].sort((a, b) => a.onsetSeconds - b.onsetSeconds);
  const build = (start, end) => {
    if (start >= end) return null;
    const mid = start + end >>> 1;
    const note = sorted[mid];
    const left = build(start, mid);
    const right = build(mid + 1, end);
    return { note, left, right, maxEnd: Math.max(note.onsetSeconds + note.durationSeconds, left?.maxEnd ?? 0, right?.maxEnd ?? 0) };
  };
  return { root: build(0, sorted.length) };
}
function visibleNotes(index, time, lookAhead = 5) {
  const result = [];
  const visit = (node) => {
    if (!node || node.maxEnd <= time) return;
    visit(node.left);
    if (node.note.onsetSeconds > time + lookAhead) return;
    if (node.note.onsetSeconds + node.note.durationSeconds > time) result.push(node.note);
    visit(node.right);
  };
  visit(index.root);
  return result;
}
function noteGeometry(note, time, keyboardY, lookAhead = 5) {
  const pixelsPerSecond = keyboardY / lookAhead;
  const bottom = keyboardY - (note.onsetSeconds - time) * pixelsPerSecond;
  const top = bottom - note.durationSeconds * pixelsPerSecond;
  return { top, y: Math.max(0, top), height: Math.max(0, Math.min(keyboardY, bottom) - Math.max(0, top)), bottom };
}
export {
  WATERFALL_COLORS,
  indexNoteWindow,
  isBlackKey,
  noteGeometry,
  pianoKeys,
  pitchLabel,
  visibleNotes
};
