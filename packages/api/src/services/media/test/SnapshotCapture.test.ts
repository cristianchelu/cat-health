import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';

import type { PendingMedia } from '../MediaManager.ts';
import { SnapshotCapture } from '../SnapshotCapture.ts';

/** Lets the promise chain of a frame that was just taken run to its end. */
const settle = () => new Promise((resolve) => setImmediate(resolve));

/**
 * A camera whose frames live in `held` rather than on disk: a frame is there
 * from the moment it is taken until its `cleanup` runs.
 */
function fakeCamera() {
  const held = new Set<string>();
  let taken = 0;
  const takeSnapshot = async (): Promise<PendingMedia> => {
    taken += 1;
    const path = `frame-${taken}.jpg`;
    held.add(path);
    return { path, metadata: {}, cleanup: async () => void held.delete(path) };
  };
  return { held, takeSnapshot, taken: () => taken };
}

describe('SnapshotCapture', () => {
  beforeEach(() => {
    mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  });

  afterEach(() => {
    mock.timers.reset();
    mock.restoreAll();
  });

  it('takes the first frame after the delay, then one per interval', async () => {
    const camera = fakeCamera();
    const capture = new SnapshotCapture(camera.takeSnapshot, {
      intervalSec: 2,
      firstFrameDelaySec: 1,
    });
    capture.start();

    mock.timers.tick(999);
    assert.equal(camera.taken(), 0);

    mock.timers.tick(1);
    await settle();
    mock.timers.tick(2000);
    await settle();
    mock.timers.tick(2000);
    await settle();

    assert.deepEqual(
      capture.frames.map((frame) => frame.path),
      ['frame-1.jpg', 'frame-2.jpg', 'frame-3.jpg'],
    );
  });

  it('takes a single frame when there is no interval', async () => {
    const camera = fakeCamera();
    const capture = new SnapshotCapture(camera.takeSnapshot, {
      intervalSec: 0,
      firstFrameDelaySec: 0,
    });
    capture.start();

    mock.timers.tick(0);
    await settle();
    mock.timers.tick(60_000);
    await settle();

    assert.equal(camera.taken(), 1);
  });

  it('skips a tick while the previous frame is still being taken', async () => {
    const camera = fakeCamera();
    let release = () => {};
    const slowSnapshot = async () => {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      return camera.takeSnapshot();
    };
    const capture = new SnapshotCapture(slowSnapshot, {
      intervalSec: 1,
      firstFrameDelaySec: 0,
    });
    capture.start();

    mock.timers.tick(3000);
    release();
    await capture.settled();

    assert.equal(camera.taken(), 1);
  });

  it('takes nothing more once stopped, and keeps what it took', async () => {
    const camera = fakeCamera();
    const capture = new SnapshotCapture(camera.takeSnapshot, {
      intervalSec: 1,
      firstFrameDelaySec: 0,
    });
    capture.start();
    mock.timers.tick(0);
    await settle();

    capture.stop();
    mock.timers.tick(60_000);
    await settle();

    assert.equal(camera.taken(), 1);
    assert.deepEqual([...camera.held], ['frame-1.jpg']);
  });

  it('never starts when stopped before its first frame', async () => {
    const camera = fakeCamera();
    const capture = new SnapshotCapture(camera.takeSnapshot, {
      intervalSec: 1,
      firstFrameDelaySec: 5,
    });
    capture.start();

    capture.stop();
    mock.timers.tick(60_000);
    await settle();

    assert.equal(camera.taken(), 0);
  });

  it('discards every frame, the one still being taken included', async () => {
    const camera = fakeCamera();
    const capture = new SnapshotCapture(camera.takeSnapshot, {
      intervalSec: 1,
      firstFrameDelaySec: 0,
    });
    capture.start();
    mock.timers.tick(0);
    await settle();
    // The second frame is requested here and lands only during the discard.
    mock.timers.tick(1000);

    await capture.discard();

    assert.equal(camera.taken(), 2);
    assert.equal(camera.held.size, 0);
  });

  it('keeps taking frames after one fails', async () => {
    const camera = fakeCamera();
    let calls = 0;
    const flakySnapshot = async () => {
      calls += 1;
      if (calls === 1) throw new Error('camera unreachable');
      return camera.takeSnapshot();
    };
    const capture = new SnapshotCapture(flakySnapshot, {
      intervalSec: 1,
      firstFrameDelaySec: 0,
    });
    mock.method(console, 'error', () => {});
    capture.start();

    mock.timers.tick(0);
    await settle();
    mock.timers.tick(1000);
    await settle();

    assert.equal(capture.frames.length, 1);
  });
});
