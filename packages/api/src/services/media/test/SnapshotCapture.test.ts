import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import sharp from 'sharp';

import type { Camera } from '../../devices/types.ts';
import type { PendingMedia } from '../MediaManager.ts';
import { SnapshotCapture, takeCameraSnapshot } from '../SnapshotCapture.ts';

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

describe('takeCameraSnapshot', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'cat-health-snapshot-'));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  const staging = {
    createPendingMedia: async (
      extension: string,
      metadata: PendingMedia['metadata'],
    ): Promise<PendingMedia> => {
      const path = join(dir, `staged.${extension}`);
      return { path, metadata, cleanup: () => rm(path, { force: true }) };
    },
  };

  const cameraWith = (frame: Buffer | undefined): Camera => ({
    deviceId: 7,
    connect: async () => {},
    disconnect: async () => {},
    getStatus: () => 'online',
    getSnapshotBuffer: async () => frame,
  });

  it('stages the frame cropped and turned, with the size it was saved at', async () => {
    const frame = await sharp({
      create: {
        width: 200,
        height: 100,
        channels: 3,
        background: { r: 0, g: 0, b: 255 },
      },
    })
      .jpeg()
      .toBuffer();

    const staged = await takeCameraSnapshot(
      cameraWith(frame),
      { crop: { left: 0, top: 0, width: 0.5, height: 0.6 }, rotate: 90 },
      staging,
    );

    assert.ok(staged);
    assert.deepEqual(staged.metadata, { width: 60, height: 100 });
    const saved = await sharp(staged.path).metadata();
    assert.deepEqual(
      [saved.format, saved.width, saved.height],
      ['jpeg', 60, 100],
    );
  });

  it('stages nothing when the camera has no frame', async () => {
    const staged = await takeCameraSnapshot(cameraWith(undefined), {}, staging);
    assert.equal(staged, undefined);
  });

  it('leaves no file behind when the frame is not a picture', async () => {
    await assert.rejects(() =>
      takeCameraSnapshot(cameraWith(Buffer.from('<html>')), {}, staging),
    );
    assert.equal(existsSync(join(dir, 'staged.jpg')), false);
  });
});
