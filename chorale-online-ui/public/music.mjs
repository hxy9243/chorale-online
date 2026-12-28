import { scoreTimeline as buildScoreTimeline } from './vendor/chorale-score.mjs';

export const CHORALE_SOUNDFONT_URL = 'https://paulrosen.github.io/midi-js-soundfonts/abcjs/';
export const CHORALE_SOUNDFONT_VOLUME = 0.4;
export const DEFAULT_TEMPO_BPM = 92;

const INLINE_TEMPO_RE = /\[Q:[^\]]+\]/i;
const HAIRPIN_DECOR_RE = /![<>][()]!/g;
const DECOR_BEFORE_TEMPO_RE = /(![^!\n]+!)([ \t]*)(\[Q:[^\]]+\])/gi;
const DEFAULT_QUARTER_SEC_PER_UNIT = 60 / (DEFAULT_TEMPO_BPM * 0.25);

/**
 * Gently compresses MIDI velocity to prevent abcjs cross-voice dynamic leaks
 * and near-silent treble passages while preserving musical phrasing.
 */
export function normalizeVelocity(rawVelocity) {
  if (!Number.isFinite(rawVelocity)) return 90;
  const clamped = Math.max(0, Math.min(127, rawVelocity));
  return Math.round(62 + (clamped / 127) * 48);
}

function tempoDurationToWholeNotes(duration) {
  if (Array.isArray(duration) && duration.length && Number.isFinite(duration[0]) && duration[0] > 0) {
    return duration.reduce((sum, part) => sum + (Number.isFinite(part) && part > 0 ? part : 0), 0);
  }
  return 0.25;
}

function stripCommentsForTempoScan(abc) {
  let inText = false;
  return abc.split(/(\r?\n)/).map((part, index) => {
    if (index % 2 === 1) return part;
    if (/^[ \t]*%%begintext\b/i.test(part)) inText = true;
    const masked = inText || /^[ \t]*[A-Za-z]:/.test(part)
      ? ''
      : part.replace(/"(?:\\.|[^"\\])*"|%.*$/g, (match) => ' '.repeat(match.length));
    if (/^[ \t]*%%endtext\b/i.test(part)) inText = false;
    return masked;
  }).join('');
}

export function hasInlineTempo(abcSource) {
  if (typeof abcSource !== 'string' || !abcSource.includes('[Q:')) return false;
  return INLINE_TEMPO_RE.test(stripCommentsForTempoScan(abcSource));
}

function normalizeInlineTempoForParse(abcSource) {
  let inText = false;
  return abcSource.split(/(\r?\n)/).map((part, index) => {
    if (index % 2 === 1) return part;
    if (/^[ \t]*%%begintext\b/i.test(part)) inText = true;
    let out = part;
    if (!inText && !/^[ \t]*[A-Za-z]:/.test(part)) {
      out = out
        .replace(HAIRPIN_DECOR_RE, (match) => ' '.repeat(match.length))
        .replace(DECOR_BEFORE_TEMPO_RE, '$3$2$1');
    }
    if (/^[ \t]*%%endtext\b/i.test(part)) inText = false;
    return out;
  }).join('');
}

function meterWholeNotes(meter) {
  if (!meter) return 1;
  if (meter.type === 'common_time' || meter.type === 'cut_time') return 1;
  if (meter.type === 'specified' && meter.value?.length) {
    const num = String(meter.value[0].num ?? '').split('+').reduce((sum, part) => sum + Number(part), 0);
    const den = Number(meter.value[0].den);
    if (Number.isFinite(num) && num > 0 && Number.isFinite(den) && den > 0) return num / den;
  }
  return 1;
}

/**
 * Extracts inline `[Q:...]` tempo changes in unwarped whole-note units using
 * abcjs parsing so mid-measure, multi-voice, and `!pp![Q:...]` markings align
 * identically with `setUpAudio()` and `setTiming()`.
 */
export function extractInlineTempoEvents(abcSource, abcjs = globalThis.ABCJS) {
  if (!hasInlineTempo(abcSource) || typeof abcjs?.parseOnly !== 'function') return [];
  const normalized = normalizeInlineTempoForParse(abcSource);
  let tune;
  try { [tune] = abcjs.parseOnly(normalized); }
  catch { return []; }
  if (!tune?.lines?.length) return [];

  const events = [];
  let lineStartUnit = 0;
  let activeMeter = meterWholeNotes(tune.getMeter?.());

  for (const line of tune.lines) {
    let maxLineUnit = lineStartUnit;
    const staves = line.staff ?? [];
    for (const staff of staves) {
      if (staff?.meter) activeMeter = meterWholeNotes(staff.meter);
      const voices = staff?.voices ?? [];
      for (const voice of voices) {
        let u = lineStartUnit;
        let tupletMult = 1;
        let tupletRem = 0;
        let voiceMeter = activeMeter;
        for (const el of voice ?? []) {
          if (el?.el_type === 'meter') {
            voiceMeter = meterWholeNotes(el);
            continue;
          }
          if (el?.el_type === 'tempo' && Number(el.bpm) > 0) {
            const beatDur = tempoDurationToWholeNotes(el.duration);
            events.push({
              unit: u,
              bpm: Number(el.bpm),
              beatDuration: beatDur,
              secPerUnit: 60 / (Number(el.bpm) * beatDur),
            });
            continue;
          }
          if (el?.el_type === 'note' && el.rest?.type !== 'spacer') {
            if (el.rest?.type === 'multimeasure' && Number(el.rest.number) > 0) {
              u += Number(el.rest.number) * voiceMeter;
              continue;
            }
            if (Number.isFinite(el.duration) && el.duration > 0) {
              if (el.startTriplet && el.tripletMultiplier !== undefined) {
                tupletMult = el.tripletMultiplier;
                tupletRem = el.tripletR ?? el.startTriplet;
              }
              const eff = el.duration * (tupletRem > 0 ? tupletMult : 1);
              if (tupletRem > 0) tupletRem -= 1;
              u += eff;
            }
          }
        }
        if (u > maxLineUnit) maxLineUnit = u;
      }
    }
    lineStartUnit = maxLineUnit;
  }

  const byUnit = new Map();
  for (const event of events) {
    byUnit.set(Math.round(event.unit * 1e6), event);
  }
  return [...byUnit.values()].sort((a, b) => a.unit - b.unit);
}

/**
 * Builds a single strictly monotonic piecewise-linear tempo map shared by
 * audio note onsets, SoundFont playback, and measure/cursor highlighting.
 */
export function createTempoMap(inlineEvents, initialSecPerUnit, baseSecPerUnit = initialSecPerUnit) {
  const segs = [];
  const startRate = Number.isFinite(initialSecPerUnit) && initialSecPerUnit > 0
    ? initialSecPerUnit
    : DEFAULT_QUARTER_SEC_PER_UNIT;
  const rawBaseRate = Number.isFinite(baseSecPerUnit) && baseSecPerUnit > 0
    ? baseSecPerUnit
    : startRate;

  if (!inlineEvents.length || inlineEvents[0].unit > 0) {
    segs.push({ unit: 0, sec: 0, secPerUnit: startRate });
  }
  for (const ev of inlineEvents) {
    if (!Number.isFinite(ev.unit) || ev.unit < 0 || !Number.isFinite(ev.secPerUnit) || ev.secPerUnit <= 0) continue;
    const prev = segs.at(-1);
    if (prev && Math.abs(ev.unit - prev.unit) < 1e-9) {
      prev.secPerUnit = ev.secPerUnit;
    } else {
      const sec = prev ? prev.sec + (ev.unit - prev.unit) * prev.secPerUnit : 0;
      segs.push({ unit: ev.unit, sec, secPerUnit: ev.secPerUnit });
    }
  }

  const hasWarping = segs.length > 1 || Math.abs(segs[0].secPerUnit - rawBaseRate) > 1e-9;

  function warpUnit(unit) {
    if (!Number.isFinite(unit) || unit <= 0) return 0;
    let low = 0;
    let high = segs.length - 1;
    while (low < high) {
      const mid = (low + high + 1) >>> 1;
      if (segs[mid].unit <= unit) low = mid;
      else high = mid - 1;
    }
    const seg = segs[low];
    return seg.sec + (unit - seg.unit) * seg.secPerUnit;
  }

  function warpTime(unwarpedSeconds) {
    if (!Number.isFinite(unwarpedSeconds) || unwarpedSeconds <= 0) return 0;
    return warpUnit(unwarpedSeconds / rawBaseRate);
  }

  function unwarpTime(warpedSeconds) {
    if (!Number.isFinite(warpedSeconds) || warpedSeconds <= 0) return 0;
    let low = 0;
    let high = segs.length - 1;
    while (low < high) {
      const mid = (low + high + 1) >>> 1;
      if (segs[mid].sec <= warpedSeconds) low = mid;
      else high = mid - 1;
    }
    const seg = segs[low];
    const unit = seg.unit + (warpedSeconds - seg.sec) / seg.secPerUnit;
    return unit * rawBaseRate;
  }

  return { hasWarping, baseSecPerUnit: rawBaseRate, initialSecPerUnit: segs[0].secPerUnit, segments: segs, warpUnit, warpTime, unwarpTime };
}

export function buildScoreTempoMap(abcSource, tune, {
  baseSecPerUnit = 0,
  defaultTempoBpm = DEFAULT_TEMPO_BPM,
  abcjs = globalThis.ABCJS,
} = {}) {
  const hasExplicitTempo = Number(tune?.metaText?.tempo?.bpm) > 0
    || (typeof abcSource === 'string' && /^Q:/m.test(abcSource));
  const fallbackRate = 60 / (defaultTempoBpm * 0.25);
  const initialSecPerUnit = hasExplicitTempo
    ? (baseSecPerUnit > 0 ? baseSecPerUnit : fallbackRate)
    : fallbackRate;
  const inlineEvents = extractInlineTempoEvents(abcSource, abcjs);
  return createTempoMap(inlineEvents, initialSecPerUnit, baseSecPerUnit > 0 ? baseSecPerUnit : initialSecPerUnit);
}

export function warpTimelineEvents(events, tempoMap, warpedEvents = new WeakSet()) {
  if (!tempoMap?.hasWarping || !Array.isArray(events)) return events;
  for (const event of events) {
    if (!event || warpedEvents.has(event)) continue;
    warpedEvents.add(event);
    const rawTime = Number.isFinite(event.time) ? event.time : (Number(event.milliseconds) || 0) / 1000;
    const warped = tempoMap.warpTime(rawTime);
    event.time = warped;
    event.milliseconds = warped * 1000;
  }
  return events;
}

export function applyTempoMapToTimeline(timeline, tempoMap, { warpedEvents = new WeakSet() } = {}) {
  if (!timeline) return timeline;
  const map = tempoMap?.hasWarping ? tempoMap : null;

  const warpedNotes = (timeline.notes ?? []).map((note) => {
    const volume = normalizeVelocity(note.volume);
    if (!map) return { ...note, volume };
    const startUnit = note.onsetSeconds / map.baseSecPerUnit;
    const endUnit = (note.onsetSeconds + note.durationSeconds) / map.baseSecPerUnit;
    const onsetSeconds = map.warpUnit(startUnit);
    const durationSeconds = Math.max(1e-6, map.warpUnit(endUnit) - onsetSeconds);
    return { ...note, onsetSeconds, durationSeconds, volume };
  });

  if (map) {
    warpTimelineEvents(timeline.events, map, warpedEvents);
    warpTimelineEvents(timeline.measures, map, warpedEvents);
  }

  let audio = timeline.audio ?? null;
  if (audio?.sequence?.tracks) {
    const refRate = map ? map.initialSecPerUnit : audio.millisecondsPerMeasure / 1000 / Math.max(1e-9, audio.barLength ?? 1);
    const warpedTracks = audio.sequence.tracks.map((track) => track.map((event) => {
      if (event.cmd !== 'note') return event;
      const volume = normalizeVelocity(event.volume);
      if (!map) return { ...event, volume };
      const onsetSec = map.warpUnit(event.start);
      const endSec = map.warpUnit(event.start + event.duration);
      return {
        ...event,
        volume,
        start: onsetSec / refRate,
        duration: Math.max(1e-6, (endSec - onsetSec) / refRate),
      };
    }));
    const rawTotal = audio.sequence.totalDuration || 0;
    const totalDuration = map ? map.warpUnit(rawTotal) / refRate : rawTotal;
    const sequence = {
      ...audio.sequence,
      tracks: warpedTracks,
      totalDuration,
    };
    const barLength = audio.barLength;
    const millisecondsPerMeasure = map && barLength > 0
      ? refRate * barLength * 1000
      : audio.millisecondsPerMeasure;
    audio = { ...audio, sequence, millisecondsPerMeasure };
  }

  const lastNoteEnd = warpedNotes.reduce((max, note) => Math.max(max, note.onsetSeconds + note.durationSeconds), 0);
  const rawDuration = Number(timeline.duration) || 0;
  const duration = map ? Math.max(lastNoteEnd, map.warpTime(rawDuration)) : Math.max(lastNoteEnd, rawDuration);

  timeline.notes = warpedNotes;
  timeline.audio = audio;
  timeline.duration = duration;
  return timeline;
}

export function scoreTimeline(tune, {
  chordsOff = true,
  abcSource = null,
  defaultTempoBpm = DEFAULT_TEMPO_BPM,
} = {}) {
  let sequence;
  const timeline = buildScoreTimeline({
    setUpAudio: () => (sequence = tune.setUpAudio({ chordsOff })),
    millisecondsPerMeasure: (tempo) => tune.millisecondsPerMeasure(tempo),
    getBarLength: () => tune.getBarLength(),
    setTiming: () => tune.setTiming(),
    get totalTime() { return tune.totalTime; },
  });
  const barLength = typeof tune.getBarLength === 'function' ? tune.getBarLength() : 0;
  const millisecondsPerMeasure = sequence ? tune.millisecondsPerMeasure(sequence.tempo) : 0;
  const baseSecPerUnit = barLength > 0 && millisecondsPerMeasure > 0
    ? (millisecondsPerMeasure / 1000) / barLength
    : 0;
  const audio = sequence && Number.isFinite(millisecondsPerMeasure) && millisecondsPerMeasure > 0 ? {
    sequence,
    millisecondsPerMeasure,
    barLength,
    chordsOff,
    meterFraction: tune.getMeterFraction?.() ?? { num: 4, den: 4 },
    pickupLength: tune.getPickupLength?.() ?? 0,
    beatsPerMeasure: tune.getBeatsPerMeasure?.() ?? 4,
  } : null;
  const result = { ...timeline, audio };
  const tempoMap = buildScoreTempoMap(abcSource, tune, { baseSecPerUnit, defaultTempoBpm });
  return applyTempoMapToTimeline(result, tempoMap);
}

function hasPlayableNotes(sequence) {
  return Boolean(sequence?.tracks?.some((track) => track.some((event) => event.cmd === 'note' && event.pitch !== undefined)));
}

// Local fallback sample bank: A0–C8 in minor thirds, in consecutive five-second slots.
const pianoFirstPitch = 21;
const pianoPitchStep = 3;
const pianoSampleCount = 30;
const pianoSampleSeconds = 5;
const pianoBuffers = new WeakMap();

export function computePianoSlotGains(buffer) {
  const defaultGains = new Float32Array(pianoSampleCount).fill(1);
  if (!buffer || typeof buffer.getChannelData !== 'function' || !buffer.sampleRate) return defaultGains;
  const data = buffer.getChannelData(0);
  const sr = buffer.sampleRate;
  const slotSamples = pianoSampleSeconds * sr;
  const rmsValues = [];
  for (let idx = 0; idx < pianoSampleCount; idx += 1) {
    const start = Math.floor(idx * slotSamples);
    const end = Math.min(data.length, Math.floor((idx + 1) * slotSamples));
    if (start >= end) { rmsValues.push(0); continue; }
    let peak = 0;
    for (let i = start; i < end; i += 1) {
      const abs = Math.abs(data[i]);
      if (abs > peak) peak = abs;
    }
    if (peak <= 1e-5) { rmsValues.push(0); continue; }
    const threshold = 0.05 * peak;
    let onset = start;
    for (let i = start; i < end; i += 1) {
      if (Math.abs(data[i]) >= threshold) { onset = i; break; }
    }
    const windowEnd = Math.min(end, onset + Math.floor(0.25 * sr));
    const count = windowEnd - onset;
    if (count <= 0) { rmsValues.push(0); continue; }
    let sumSq = 0;
    for (let i = onset; i < windowEnd; i += 1) sumSq += data[i] * data[i];
    rmsValues.push(Math.sqrt(sumSq / count));
  }
  const positive = rmsValues.filter((value) => value > 1e-5).sort((a, b) => a - b);
  if (!positive.length) return defaultGains;
  const targetRms = positive[Math.floor(positive.length / 2)];
  const gains = new Float32Array(pianoSampleCount);
  for (let idx = 0; idx < pianoSampleCount; idx += 1) {
    const rms = rmsValues[idx];
    gains[idx] = rms > 1e-5 ? Math.max(0.6, Math.min(2.8, targetRms / rms)) : 1;
  }
  return gains;
}

function loadGrandPiano(context) {
  if (!pianoBuffers.has(context)) {
    const url = globalThis.choralePreview?.grandPianoUrl ?? '/assets/grand-piano.mp3';
    const loading = fetch(url).then((response) => {
      if (!response.ok) throw new Error(`Piano samples returned HTTP ${response.status}.`);
      return response.arrayBuffer();
    }).then((bytes) => context.decodeAudioData(bytes)).then((buffer) => ({
      buffer,
      slotGains: computePianoSlotGains(buffer),
    })).catch((error) => {
      pianoBuffers.delete(context);
      throw new Error('The grand piano voice could not be loaded.', { cause: error });
    });
    pianoBuffers.set(context, loading);
  }
  return pianoBuffers.get(context);
}

export function lastIndexAt(items, time, timestamp) {
  let low = 0;
  let high = items.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (timestamp(items[mid]) <= time) low = mid + 1;
    else high = mid;
  }
  return low - 1;
}

export function measureNumberAt(timeline, scoreTime) {
  const index = lastIndexAt(timeline.events, scoreTime + .001, (event) => event.time);
  return (timeline.events[index]?.measureNumber ?? 0) + 1;
}

export function timeLabel(seconds) {
  const whole = Math.max(0, Math.floor(seconds || 0));
  return Math.floor(whole / 60) + ':' + String(whole % 60).padStart(2, '0');
}

export class Player {
  constructor(audioContext, destination = audioContext.destination, options = {}) {
    this.context = audioContext;
    this.mix = audioContext.createGain();
    this.mix.connect(destination);
    this.createSynth = options.CreateSynth ?? globalThis.ABCJS?.synth?.CreateSynth ?? null;
    this.notes = [];
    this.audio = null;
    this.rendered = null;
    this.useFallback = false;
    this.bufferSource = null;
    this.prepareToken = 0;
    this.duration = 0;
    this.offset = 0;
    this.rate = 1;
    this.volume = 1;
    this.muted = false;
    this.running = false;
  }

  load(timeline) {
    this.pause();
    this.prepareToken++;
    this.notes = timeline.notes;
    this.audio = timeline.audio ?? null;
    this.duration = timeline.duration;
    this.offset = 0;
    this.loop = null;
    this.useFallback = false;
    if (this.rendered?.audio !== this.audio) this.rendered = null;
  }

  get time() {
    return this.running
      ? Math.min(this.duration, this.offset + Math.max(0, this.context.currentTime - this.epoch) * this.rate)
      : this.offset;
  }

  async renderSynth(audio, rate) {
    const CreateSynth = this.createSynth;
    if (!CreateSynth || !audio) return null;
    const synth = new CreateSynth();
    const millisecondsPerMeasure = audio.millisecondsPerMeasure / rate;
    const visualObj = {
      setUpAudio: () => audio.sequence,
      getMeterFraction: () => audio.meterFraction,
      getPickupLength: () => audio.pickupLength,
      getBeatsPerMeasure: () => audio.beatsPerMeasure,
      millisecondsPerMeasure: () => millisecondsPerMeasure,
    };
    const initResult = await synth.init({
      audioContext: this.context,
      visualObj,
      millisecondsPerMeasure,
      options: {
        soundFontUrl: CHORALE_SOUNDFONT_URL,
        soundFontVolumeMultiplier: CHORALE_SOUNDFONT_VOLUME,
        chordsOff: audio.chordsOff ?? true,
        pan: [0],
      },
    });
    // abcjs CreateSynth._loadBatch swallows fetch rejections and leaves loaded/cached empty.
    if (!initResult) throw new Error('SoundFont samples could not be loaded.');
    if (hasPlayableNotes(audio.sequence) && !initResult.loaded?.length && !initResult.cached?.length) {
      throw new Error('SoundFont samples could not be loaded.');
    }
    await synth.prime();
    const buffer = synth.getAudioBuffer?.();
    if (!buffer) throw new Error('SoundFont audio buffer could not be rendered.');
    return { audio, rate, buffer };
  }

  async prepare() {
    const token = ++this.prepareToken;
    await this.context.resume();
    if (token !== this.prepareToken) return;
    if (this.context.state !== 'running') throw new Error('The browser did not start audio.');
    if (this.audio && this.createSynth && !this.useFallback) {
      if (this.rendered?.audio === this.audio && this.rendered.rate === this.rate) return;
      try {
        const rendered = await this.renderSynth(this.audio, this.rate);
        if (token !== this.prepareToken) return;
        if (rendered) {
          this.rendered = rendered;
          this.useFallback = false;
          return;
        }
      } catch (error) {
        if (token !== this.prepareToken) return;
        console.warn('Chorale SoundFont init failed, falling back to local grand piano:', error);
        this.rendered = null;
      }
    }
    this.useFallback = true;
    this.piano ??= await loadGrandPiano(this.context);
  }

  hasRenderedBuffer() {
    return Boolean(this.rendered && !this.useFallback && this.rendered.audio === this.audio && this.rendered.rate === this.rate);
  }

  start() {
    const useBuffer = this.hasRenderedBuffer();
    if (this.running || (!useBuffer && !this.piano) || !this.notes.length || this.duration <= 0) return;
    if (this.loop && (this.offset < this.loop.start || this.offset >= this.loop.end)) this.offset = this.loop.start;
    if (this.offset >= this.duration) this.offset = 0;
    this.running = true;
    this.bus = this.context.createGain();
    this.bus.connect(this.mix);
    this.epoch = this.context.currentTime + .025;
    if (useBuffer) {
      const bufferOffset = Math.max(0, this.offset / this.rate);
      if (bufferOffset < this.rendered.buffer.duration) {
        const maxScoreEnd = this.loop ? Math.min(this.loop.end, this.duration) : this.duration;
        const bufferEnd = Math.min(this.rendered.buffer.duration, maxScoreEnd / this.rate + (this.loop ? 0 : .2));
        const bufferDuration = Math.max(0, bufferEnd - bufferOffset);
        const source = this.context.createBufferSource();
        source.buffer = this.rendered.buffer;
        source.connect(this.bus);
        source.onended = () => { source.disconnect(); };
        source.start(this.epoch, bufferOffset, bufferDuration > 0 ? bufferDuration : undefined);
        this.bufferSource = source;
      }
      this.next = this.notes.length;
    } else {
      this.next = lastIndexAt(this.notes, this.offset - .00001, (note) => note.onsetSeconds) + 1;
      for (let index = 0; index < this.next; index++) {
        const note = this.notes[index];
        if (note.onsetSeconds + note.durationSeconds > this.offset) this.sound(note);
      }
      this.schedule();
    }
    this.timer = setInterval(() => this.schedule(), 32);
  }

  pause() {
    this.offset = this.time;
    this.running = false;
    clearInterval(this.timer);
    if (this.bufferSource) {
      const source = this.bufferSource;
      this.bufferSource = null;
      try { source.stop(this.context.currentTime + .04); } catch { /* Already stopped. */ }
    }
    if (this.bus) {
      const bus = this.bus;
      bus.gain.setTargetAtTime(0, this.context.currentTime, .005);
      setTimeout(() => bus.disconnect(), 35);
      this.bus = null;
    }
  }

  seek(seconds) {
    const resume = this.running;
    this.pause();
    this.offset = Math.max(0, Math.min(seconds, this.duration));
    if (resume && this.offset < this.duration) this.start();
  }

  setRate(rate) {
    const resume = this.running;
    this.pause();
    this.rate = rate;
    if (!resume) return;
    if (this.audio && this.createSynth && !this.useFallback && this.rendered?.rate !== rate) {
      const token = this.prepareToken + 1;
      this.prepare().then(() => {
        if (token === this.prepareToken && !this.running) this.start();
      }).catch((error) => console.warn('Could not re-render playback speed:', error));
      return;
    }
    this.start();
  }

  mute(muted) {
    this.muted = muted;
    this.setVolume(this.volume);
  }

  setVolume(volume) {
    this.volume = volume;
    this.mix.gain.setTargetAtTime(this.muted ? 0 : volume, this.context.currentTime, .012);
  }

  setLoop(range) {
    this.loop = range;
  }

  dispose() {
    this.pause();
    this.prepareToken++;
    this.mix.disconnect();
  }

  schedule() {
    if (this.loop && this.time >= this.loop.end) {
      this.seek(this.loop.start);
      return;
    }
    if (!this.hasRenderedBuffer()) {
      const cutoff = Math.min(this.time + .20 * this.rate, (this.loop?.end ?? Infinity) - .000001);
      while (this.next < this.notes.length && this.notes[this.next].onsetSeconds <= cutoff) {
        this.sound(this.notes[this.next]);
        this.next++;
      }
    }
    if (this.time >= this.duration) this.pause();
  }

  sound(note) {
    const now = this.context.currentTime;
    const onset = this.epoch + (note.onsetSeconds - this.offset) / this.rate;
    const start = Math.max(now + .002, onset);
    const noteEnd = Math.min(note.onsetSeconds + note.durationSeconds, this.loop?.end ?? Infinity);
    const end = this.epoch + (noteEnd - this.offset) / this.rate;
    if (end <= start) return;

    const sampleIndex = Math.max(0, Math.min(pianoSampleCount - 1,
      Math.round((note.midiPitch - pianoFirstPitch) / pianoPitchStep)));
    const referencePitch = pianoFirstPitch + sampleIndex * pianoPitchStep;
    const pitchRatio = 2 ** ((note.midiPitch - referencePitch) / 12);
    const pianoAsset = this.piano;
    const pianoBuffer = pianoAsset.buffer ?? pianoAsset;
    const slotGains = pianoAsset.slotGains;
    const sampleOffset = sampleIndex * pianoSampleSeconds + (start - onset) * pitchRatio;
    const sampleEnd = Math.min((sampleIndex + 1) * pianoSampleSeconds, pianoBuffer.duration);
    if (sampleOffset >= sampleEnd) return;

    const velocity = normalizeVelocity(note.volume);
    const slotGain = slotGains?.[sampleIndex] ?? 1;
    const volume = .30 * (velocity / 100) ** 0.85 * slotGain;
    const source = this.context.createBufferSource();
    const gain = this.context.createGain();
    source.buffer = pianoBuffer;
    source.playbackRate.value = pitchRatio;
    source.connect(gain);
    gain.connect(this.bus);
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(volume, Math.min(start + .005, end));
    gain.gain.setTargetAtTime(0, end, .025);
    source.onended = () => { source.disconnect(); gain.disconnect(); };
    source.start(start, sampleOffset);
    source.stop(Math.min(end + .12, start + (sampleEnd - sampleOffset) / pitchRatio));
  }
}
