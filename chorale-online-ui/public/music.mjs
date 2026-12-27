import { scoreTimeline as buildScoreTimeline } from './vendor/chorale-score.mjs';

export function scoreTimeline(tune) {
  return buildScoreTimeline({
    setUpAudio: () => tune.setUpAudio({ chordsOff: true }),
    millisecondsPerMeasure: (tempo) => tune.millisecondsPerMeasure(tempo),
    getBarLength: () => tune.getBarLength(),
    setTiming: () => tune.setTiming(),
    get totalTime() { return tune.totalTime; },
  });
}

// The sample file holds A0–C8 in minor thirds, in consecutive five-second slots.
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
  constructor(audioContext, destination = audioContext.destination) {
    this.context = audioContext;
    this.mix = audioContext.createGain();
    this.mix.connect(destination);
    this.notes = [];
    this.duration = 0;
    this.offset = 0;
    this.rate = 1;
    this.volume = 1;
    this.muted = false;
    this.running = false;
  }

  load(timeline) {
    this.pause();
    this.notes = timeline.notes;
    this.duration = timeline.duration;
    this.offset = 0;
    this.loop = null;
  }

  get time() {
    return this.running
      ? Math.min(this.duration, this.offset + Math.max(0, this.context.currentTime - this.epoch) * this.rate)
      : this.offset;
  }

  async prepare() {
    await this.context.resume();
    if (this.context.state !== 'running') throw new Error('The browser did not start audio.');
    this.piano ??= await loadGrandPiano(this.context);
  }

  start() {
    if (this.running || !this.piano || !this.notes.length || this.duration <= 0) return;
    if (this.loop && (this.offset < this.loop.start || this.offset >= this.loop.end)) this.offset = this.loop.start;
    if (this.offset >= this.duration) this.offset = 0;
    this.running = true;
    this.bus = this.context.createGain();
    this.bus.connect(this.mix);
    this.epoch = this.context.currentTime + .025;
    this.next = lastIndexAt(this.notes, this.offset - .00001, (note) => note.onsetSeconds) + 1;
    for (let index = 0; index < this.next; index++) {
      const note = this.notes[index];
      if (note.onsetSeconds + note.durationSeconds > this.offset) this.sound(note);
    }
    this.schedule();
    this.timer = setInterval(() => this.schedule(), 32);
  }

  pause() {
    this.offset = this.time;
    this.running = false;
    clearInterval(this.timer);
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
    if (resume) this.start();
  }

  mute(muted) {
    this.muted = muted;
    this.setVolume(this.volume);
  }

  setVolume(volume) {
    this.volume = volume;
    this.mix.gain.setTargetAtTime(this.muted ? 0 : .85 * volume, this.context.currentTime, .012);
  }

  setLoop(range) {
    this.loop = range;
  }

  dispose() {
    this.pause();
    this.mix.disconnect();
  }

  schedule() {
    if (this.loop && this.time >= this.loop.end) {
      this.seek(this.loop.start);
      return;
    }
    const cutoff = Math.min(this.time + .20 * this.rate, (this.loop?.end ?? Infinity) - .000001);
    while (this.next < this.notes.length && this.notes[this.next].onsetSeconds <= cutoff) {
      this.sound(this.notes[this.next]);
      this.next++;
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
