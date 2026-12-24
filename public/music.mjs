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

export function scoreTimeline(tune) {
  const sequence = tune.setUpAudio();
  const scale = tune.millisecondsPerMeasure(sequence.tempo) / 1000 / tune.getBarLength();
  const notes = sequence.tracks.flatMap((track, voice) => track
    .filter((event) => event.cmd === 'note' && event.pitch >= 0 && event.pitch <= 127 && event.duration > 0)
    .map((event) => ({
      onsetSeconds: event.start * scale,
      durationSeconds: event.duration * scale,
      midiPitch: event.pitch,
      volume: event.volume,
      voice,
    })))
    .sort((a, b) => a.onsetSeconds - b.onsetSeconds);
  const events = tune.setTiming()
    .filter((event) => event.type === 'event')
    .map((event) => ({ ...event, time: event.milliseconds / 1000 }));
  const measures = events.filter((event, index) => event.measureStart || index === 0);
  const duration = Math.max(tune.totalTime || 0, sequence.totalDuration * scale || 0,
    notes.reduce((end, note) => Math.max(end, note.onsetSeconds + note.durationSeconds), 0));
  return { notes, events, measures, duration };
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
    this.running = false;
  }

  load(timeline) {
    this.pause();
    this.notes = timeline.notes;
    this.duration = timeline.duration;
    this.offset = 0;
  }

  get time() {
    return this.running
      ? Math.min(this.duration, this.offset + Math.max(0, this.context.currentTime - this.epoch) * this.rate)
      : this.offset;
  }

  async prepare() {
    await this.context.resume();
    if (this.context.state !== 'running') throw new Error('The browser did not start audio.');
  }

  start() {
    if (this.running || !this.notes.length || this.duration <= 0) return;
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
    this.mix.gain.setTargetAtTime(muted ? 0 : .85, this.context.currentTime, .012);
  }

  dispose() {
    this.pause();
    this.mix.disconnect();
  }

  schedule() {
    const cutoff = this.time + .20 * this.rate;
    while (this.next < this.notes.length && this.notes[this.next].onsetSeconds <= cutoff) {
      this.sound(this.notes[this.next]);
      this.next++;
    }
    if (this.time >= this.duration) this.pause();
  }

  sound(note) {
    const now = this.context.currentTime;
    const start = Math.max(now + .002, this.epoch + (note.onsetSeconds - this.offset) / this.rate);
    const end = this.epoch + (note.onsetSeconds + note.durationSeconds - this.offset) / this.rate;
    if (end <= start) return;
    const length = end - start;
    const volume = Math.max(.004, Math.min(.12, (note.volume ?? 90) / 128 * .085));
    const gain = this.context.createGain();
    const fundamental = 440 * 2 ** ((note.midiPitch - 69) / 12);
    gain.connect(this.bus);
    gain.gain.setValueAtTime(.0001, start);
    gain.gain.exponentialRampToValueAtTime(volume, start + .005);
    gain.gain.setTargetAtTime(volume * .28, start + .005, .13);
    gain.gain.setTargetAtTime(.0001, start + Math.max(.008, length), .018);

    const piano = this.wave ??= this.context.createPeriodicWave(
      new Float32Array(6), new Float32Array([0, 1, .27, .11, .05, .025]));
    const osc = this.context.createOscillator();
    osc.setPeriodicWave(piano);
    osc.frequency.value = fundamental;
    osc.connect(gain);
    osc.onended = () => { osc.disconnect(); gain.disconnect(); };
    osc.start(start);
    osc.stop(end + .10);
  }
}
