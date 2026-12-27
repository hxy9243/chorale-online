import { measureNumberAt, Player } from './music.mjs';
import { scanScoreSystems, ScoreVideoRenderer, ScoreVideoTimeline } from './vendor/chorale-score.mjs';

const mimeCandidates = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
export function recordingType() {
  if (!globalThis.MediaRecorder || !HTMLCanvasElement.prototype.captureStream) return '';
  return mimeCandidates.find((type) => MediaRecorder.isTypeSupported(type)) ?? '';
}

async function imageFromScore(svg, signal) {
  const clone = svg.cloneNode(true);
  clone.querySelectorAll('.score-cursor,.measure-selected,.abcjs-measure-hit-area').forEach((node) => node.remove());
  clone.querySelectorAll('.score-active').forEach((node) => node.classList.remove('score-active'));
  const box = svg.viewBox.baseVal;
  clone.setAttribute('width', box.width || svg.getBoundingClientRect().width);
  clone.setAttribute('height', box.height || svg.getBoundingClientRect().height);
  clone.style.cssText = '';
  const data = new XMLSerializer().serializeToString(clone);
  const src = URL.createObjectURL(new Blob([data], { type: 'image/svg+xml;charset=utf-8' }));
  try {
    const image = new Image();
    image.src = src;
    await image.decode();
    signal.throwIfAborted();
    return image;
  } finally {
    URL.revokeObjectURL(src);
  }
}

async function prepareSheet(notation, timeline, signal) {
  const svgs = [...notation.querySelectorAll(':scope svg')];
  if (!svgs.length) throw new Error('Draw a score before recording it.');
  const indexes = new Map(svgs.map((svg, index) => [svg, index]));
  const systems = await Promise.all(svgs.map(async (svg, systemIndex) => {
    const image = await imageFromScore(svg, signal);
    const system = scanScoreSystems(svg)[0];
    const box = svg.viewBox.baseVal;
    return {
      systemIndex,
      image,
      bbox: {
        systemIndex,
        lineClass: system?.lineClass ?? `abcjs-l${systemIndex}`,
        minMeasure: system?.minMeasure ?? 1,
        maxMeasure: system?.maxMeasure ?? 1,
        left: box.x,
        top: box.y,
        bottom: box.y + (box.height || image.height),
        width: box.width || image.width,
        height: box.height || image.height,
      },
    };
  }));
  const events = timeline.events.flatMap((event, index) => {
    const svg = event.elements?.flat().find((item) => indexes.has(item?.ownerSVGElement))?.ownerSVGElement;
    const systemIndex = indexes.get(svg);
    if (systemIndex === undefined || !Number.isFinite(event.left)) return [];
    const { bbox } = systems[systemIndex];
    return [{
      timeSec: event.time,
      durationSec: (timeline.events[index + 1]?.time ?? timeline.duration) - event.time,
      systemIndex,
      measureNumber: event.measureNumber == null ? bbox.minMeasure : event.measureNumber + 1,
      x: event.left,
      y: bbox.top,
      width: 0,
      height: bbox.height,
    }];
  });
  return { systems, events };
}

export function videoFrameAt(videoTimeline, timeline, time) {
  // Clamp the final sample to the score phase because this recording has no outro.
  const frame = videoTimeline.getFrameState(Math.min(time, videoTimeline.totalDurationSec - .000001));
  if (frame.scoreState) frame.scoreState.measureNumber = measureNumberAt(timeline, frame.scoreState.scoreTimeSec);
  return frame;
}

export async function recordVideo({ audio, timeline, rate, score, notation, view, signal, onProgress }) {
  const type = recordingType();
  if (!type) throw new Error('This browser does not support WebM recording.');
  if (timeline.duration / rate > 600) throw new Error('Choose a score under 10 minutes at the selected speed.');
  await audio.resume();
  const sheet = view === 'sheet' ? await prepareSheet(notation, timeline, signal) : { systems: [], events: [] };
  signal.throwIfAborted();
  const canvas = document.createElement('canvas');
  canvas.width = 1280;
  canvas.height = 720;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas rendering is unavailable in this browser.');
  const renderer = new ScoreVideoRenderer({
    visualization: view === 'sheet' ? 'sheet' : 'waterfall',
    waterfallNotes: timeline.notes,
    width: canvas.width,
    height: canvas.height,
    aspectRatio: '16:9',
    theme: view === 'sheet' ? 'warm' : 'dark',
    metadata: { title: score.title, composer: score.composer, subtitle: [score.work, score.scope].filter(Boolean).join(' · ') },
  });
  const videoTimeline = new ScoreVideoTimeline({
    introDurationSec: 0,
    outroDurationSec: 0,
    scoreDurationSec: timeline.duration,
  }, sheet.systems.map(({ bbox }) => bbox), sheet.events);
  const stream = canvas.captureStream(30);
  const sound = audio.createMediaStreamDestination();
  sound.stream.getAudioTracks().forEach((track) => stream.addTrack(track));
  const recorder = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 3_000_000 });
  const player = new Player(audio, sound);
  const chunks = [];
  let frame = 0;
  let started = false;
  try {
    await player.prepare();
    signal.throwIfAborted();
    return await new Promise((success, failure) => {
      function stop() {
        if (recorder.state !== 'inactive') recorder.stop();
      }
      function draw() {
        try { paint(); }
        catch (error) { failure(error); }
      }
      function paint() {
        const time = player.time;
        renderer.renderFrame(ctx, videoFrameAt(videoTimeline, timeline, time), sheet.systems);
        const fraction = Math.min(1, time / timeline.duration);
        onProgress(fraction);
        if (started && !player.running && time >= timeline.duration - .01) stop();
        else frame = requestAnimationFrame(draw);
      }
      recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
      recorder.onerror = (event) => failure(event.error ?? new Error('Video recording failed.'));
      recorder.onstop = () => {
        if (signal.aborted) failure(signal.reason);
        else if (!chunks.length) failure(new Error('No video frames were recorded.'));
        else success(new Blob(chunks, { type: 'video/webm' }));
      };
      signal.addEventListener('abort', stop, { once: true });
      player.load(timeline);
      player.setRate(rate);
      recorder.start(250);
      player.start();
      started = true;
      draw();
    });
  } finally {
    if (recorder.state !== 'inactive') recorder.stop();
    cancelAnimationFrame(frame);
    player.dispose();
    stream.getTracks().forEach((track) => track.stop());
  }
}
