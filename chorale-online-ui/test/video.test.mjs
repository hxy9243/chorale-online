import assert from 'node:assert/strict';
import test from 'node:test';
import { ScoreVideoTimeline } from '../public/vendor/chorale-score.mjs';
import { videoFrameAt } from '../public/video.mjs';

test('sheet and waterfall frames report the reader’s one-based measure', () => {
  const timeline = {
    events: [{ time: 0, measureNumber: 0 }, { time: 1, measureNumber: 1 }, { time: 2, measureNumber: 2 }],
  };
  const config = { introDurationSec: 0, scoreDurationSec: 3, outroDurationSec: 0 };
  const system = { systemIndex: 0, minMeasure: 1, maxMeasure: 3, top: 0, bottom: 60, height: 60, left: 0, width: 600 };
  const events = timeline.events.map(({ time, measureNumber }) => ({
    timeSec: time, durationSec: 1, systemIndex: 0, measureNumber: measureNumber + 1, x: 30 + time * 100,
  }));
  for (const frames of [new ScoreVideoTimeline(config, [system], events), new ScoreVideoTimeline(config)]) {
    assert.equal(videoFrameAt(frames, timeline, 0).scoreState.measureNumber, 1);
    assert.equal(videoFrameAt(frames, timeline, 1.5).scoreState.measureNumber, 2);
    assert.equal(videoFrameAt(frames, timeline, 3).scoreState.measureNumber, 3);
  }
});
