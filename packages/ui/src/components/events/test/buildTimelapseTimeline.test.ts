import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { GetEventMediaResponseDTO } from 'shared';

import {
  buildTimelapseTimeline,
  frameIndexAtTimelineSec,
} from '../buildTimelapseTimeline.ts';

type MediaRow = GetEventMediaResponseDTO[number];

function frame(index: number, metadata: MediaRow['metadata'] = null): MediaRow {
  return {
    id: index,
    created_at: 0,
    file_path: `events/5/frame-${index}.jpg`,
    mime_type: 'image/jpeg',
    file_size: 1024,
    description: null,
    metadata,
    relation: 'snapshot',
  };
}

const offsets = (timeline: ReturnType<typeof buildTimelapseTimeline>) =>
  timeline?.frames.map((f) => f.offsetSec);

describe('buildTimelapseTimeline', () => {
  it('has no timelapse for a single frame', () => {
    assert.equal(buildTimelapseTimeline([frame(0)], 10), null);
  });

  it('serves each frame from the media route', () => {
    const timeline = buildTimelapseTimeline([frame(0), frame(1)], 10);

    assert.deepEqual(
      timeline?.frames.map((f) => f.url),
      ['api/media/events/5/frame-0.jpg', 'api/media/events/5/frame-1.jpg'],
    );
  });

  it('places frames at the offsets they were captured at', () => {
    const timeline = buildTimelapseTimeline(
      [
        frame(0, { captureOffsetSec: 1, intervalSec: 2 }),
        frame(1, { captureOffsetSec: 3.5 }),
        frame(2, { captureOffsetSec: 5 }),
      ],
      8,
    );

    assert.deepEqual(offsets(timeline), [1, 3.5, 5]);
    assert.equal(timeline?.intervalSec, 2);
    assert.equal(timeline?.durationSec, 8);
  });

  it('ends at the last captured frame when the event has no duration', () => {
    const timeline = buildTimelapseTimeline([
      frame(0, { captureOffsetSec: 0 }),
      frame(1, { captureOffsetSec: 4 }),
    ]);

    assert.equal(timeline?.durationSec, 4);
  });

  it('rebuilds the schedule from the capture config when a frame has no offset', () => {
    const timeline = buildTimelapseTimeline(
      [
        frame(0, { intervalSec: 2, firstFrameDelaySec: 1 }),
        frame(1),
        frame(2, { captureOffsetSec: 99 }),
      ],
      10,
    );

    assert.deepEqual(offsets(timeline), [1, 3, 5]);
    assert.equal(timeline?.intervalSec, 2);
  });

  it('spreads frames evenly over the event when nothing was recorded about capture', () => {
    const timeline = buildTimelapseTimeline([frame(0), frame(1), frame(2)], 6);

    assert.deepEqual(offsets(timeline), [0, 2, 4]);
    assert.equal(timeline?.intervalSec, 2);
    assert.equal(timeline?.durationSec, 6);
  });

  it('assumes a frame a second when neither capture nor duration is known', () => {
    const timeline = buildTimelapseTimeline([frame(0), frame(1), frame(2)]);

    assert.deepEqual(offsets(timeline), [0, 1, 2]);
    assert.equal(timeline?.intervalSec, 1);
  });

  it('reports no interval for a non-positive stored one', () => {
    const timeline = buildTimelapseTimeline([
      frame(0, { captureOffsetSec: 0, intervalSec: 0 }),
      frame(1, { captureOffsetSec: 2 }),
    ]);

    assert.equal(timeline?.intervalSec, undefined);
  });
});

describe('frameIndexAtTimelineSec', () => {
  const OFFSETS = [0, 2, 4, 6];

  it('picks the frame captured nearest the playhead', () => {
    assert.equal(frameIndexAtTimelineSec(OFFSETS, 8, 4.9), 2);
  });

  it('picks the earlier frame on a tie', () => {
    assert.equal(frameIndexAtTimelineSec(OFFSETS, 8, 3), 1);
  });

  it('holds the last frame past the end of the timeline', () => {
    assert.equal(frameIndexAtTimelineSec(OFFSETS, 8, 30), 3);
  });

  it('holds the first frame before the start', () => {
    assert.equal(frameIndexAtTimelineSec(OFFSETS, 8, -5), 0);
  });
});
