import { Player, lastIndexAt } from './music.mjs';
import { WaterfallCanvasRenderer } from './vendor/waterfallCanvasRenderer.mjs';

const mimeCandidates = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
export function recordingType() {
  if (!globalThis.MediaRecorder || !HTMLCanvasElement.prototype.captureStream) return '';
  return mimeCandidates.find((type) => MediaRecorder.isTypeSupported(type)) ?? '';
}

async function imageFromScore(svg, signal) {
  const clone = svg.cloneNode(true);
  clone.querySelectorAll('.score-cursor,.measure-selected').forEach((node) => node.remove());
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

export async function recordVideo({ audio, timeline, rate, score, notation, view, signal, onProgress }) {
  const type = recordingType();
  if (!type) throw new Error('This browser does not support WebM recording.');
  if (timeline.duration / rate > 600) throw new Error('Choose a score under 10 minutes at the selected speed.');
  await audio.resume();
  const svgs = [...notation.querySelectorAll(':scope svg')];
  const parts = view === 'sheet' ? await Promise.all(svgs.map((svg) => imageFromScore(svg, signal))) : [];
  if (view === 'sheet' && !parts.length) throw new Error('Draw a score before recording it.');
  signal.throwIfAborted();
  const canvas = document.createElement('canvas');
  canvas.width = 1280;
  canvas.height = 720;
  const ctx = canvas.getContext('2d');
  const stream = canvas.captureStream(30);
  const sound = audio.createMediaStreamDestination();
  sound.stream.getAudioTracks().forEach((track) => stream.addTrack(track));
  const recorder = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 3_000_000 });
  const player = new Player(audio, sound);
  const waterfall = view === 'piano' ? new WaterfallCanvasRenderer(timeline.notes) : null;
  const chunks = [];
  let frame = 0;
  let started = false;
  try {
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
        ctx.fillStyle = '#1f1d19';
        ctx.fillRect(0, 0, 1280, 720);
        ctx.fillStyle = '#ece7dd';
        ctx.font = '46px "Instrument Serif", Georgia';
        ctx.fillText(score.title.slice(0, 100), 58, 76, 1165);
        ctx.fillStyle = '#c1b6a5';
        ctx.font = '18px "DM Sans", sans-serif';
        ctx.fillText([score.composer, score.work, score.scope].filter(Boolean).join('  ·  '), 59, 108, 1164);
        if (waterfall) {
          waterfall.render(ctx, time, { x: 58, y: 150, width: 1164, height: 500 }, 'dark');
        } else {
          const event = timeline.events[lastIndexAt(timeline.events, time, (item) => item.time)];
          const group = event?.elements?.flat().find((item) => item?.ownerSVGElement);
          const index = Math.max(0, svgs.indexOf(group?.ownerSVGElement));
          const image = parts[index] ?? parts[0];
          const scale = Math.min(1085 / image.width, 375 / image.height);
          const h = image.height * scale;
          const w = image.width * scale;
          const x = 640 - w / 2;
          const y = 400 - h / 2;
          ctx.fillStyle = '#fffdf8';
          ctx.fillRect(58, 148, 1164, 508);
          ctx.drawImage(image, x, y, w, h);
          if (event?.left != null) {
            ctx.fillStyle = '#b4472f';
            ctx.fillRect(x + event.left * scale, y + 13, 2, Math.max(0, h - 26));
          }
        }
        ctx.fillStyle = '#e2805f';
        const fraction = Math.min(1, time / timeline.duration);
        ctx.fillRect(58, 676, 1164 * fraction, 3);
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
