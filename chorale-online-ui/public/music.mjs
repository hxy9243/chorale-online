import { scoreTimeline as buildScoreTimeline } from './vendor/chorale-score.mjs';

export const CHORALE_SOUNDFONT_URL = 'https://paulrosen.github.io/midi-js-soundfonts/abcjs/';
export const CHORALE_SOUNDFONT_VOLUME = 0.4;

export function scoreTimeline(tune, { chordsOff = true } = {}) {
  let sequence;
  const timeline = buildScoreTimeline({
    setUpAudio: () => (sequence = tune.setUpAudio({ chordsOff })),
    millisecondsPerMeasure: (tempo) => tune.millisecondsPerMeasure(tempo),
    getBarLength: () => tune.getBarLength(),
    setTiming: () => tune.setTiming(),
    get totalTime() { return tune.totalTime; },
  });
  const millisecondsPerMeasure = sequence ? tune.millisecondsPerMeasure(sequence.tempo) : 0;
  const audio = sequence && Number.isFinite(millisecondsPerMeasure) && millisecondsPerMeasure > 0 ? {
    sequence,
    millisecondsPerMeasure,
    chordsOff,
    meterFraction: tune.getMeterFraction?.() ?? { num: 4, den: 4 },
    pickupLength: tune.getPickupLength?.() ?? 0,
    beatsPerMeasure: tune.getBeatsPerMeasure?.() ?? 4,
  } : null;
  return { ...timeline, audio };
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

function loadGrandPiano(context) {
  if (!pianoBuffers.has(context)) {
    const url = globalThis.choralePreview?.grandPianoUrl ?? '/assets/grand-piano.mp3';
    const loading = fetch(url).then((response) => {
      if (!response.ok) throw new Error(`Piano samples returned HTTP ${response.status}.`);
      return response.arrayBuffer();
    }).then((bytes) => context.decodeAudioData(bytes)).catch((error) => {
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
    const sampleOffset = sampleIndex * pianoSampleSeconds + (start - onset) * pitchRatio;
    const sampleEnd = Math.min((sampleIndex + 1) * pianoSampleSeconds, this.piano.duration);
    if (sampleOffset >= sampleEnd) return;

    const velocity = Math.max(0, Math.min(127, note.volume ?? 90));
    const volume = .32 * (velocity / 100) ** 1.5;
    const source = this.context.createBufferSource();
    const gain = this.context.createGain();
    source.buffer = this.piano;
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
