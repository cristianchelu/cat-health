import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { CameraIdlePoller } from '../CameraIdlePoller.ts';
import type { PreviewWatcher } from '../loadPreviewWatchers.ts';

function watcher(
  overrides: Partial<PreviewWatcher> &
    Pick<PreviewWatcher, 'deviceId' | 'cameraId'>,
): PreviewWatcher {
  return {
    config: null,
    ...overrides,
  };
}

describe('CameraIdlePoller', () => {
  it('fetches a shared camera at the tightest poll interval', async () => {
    const fetched: number[] = [];
    const remembered: Array<{ cameraId: number; jpeg: Buffer }> = [];
    const poller = new CameraIdlePoller({
      loadWatchers: async () => [
        watcher({
          deviceId: 1,
          cameraId: 9,
          config: { previewIntervalSec: 10 },
        }),
        watcher({
          deviceId: 2,
          cameraId: 9,
          config: { previewIntervalSec: 2 },
        }),
      ],
      fetchSnapshot: async (cameraId) => {
        fetched.push(cameraId);
        return Buffer.from(`cam-${cameraId}`);
      },
      remember: (cameraId, jpeg) => remembered.push({ cameraId, jpeg }),
    });

    await poller.tick(0);
    assert.deepEqual(fetched, [9]);
    assert.equal(remembered.length, 1);

    fetched.length = 0;
    await poller.tick(1999);
    assert.deepEqual(fetched, []);

    await poller.tick(2000);
    assert.deepEqual(fetched, [9]);
  });

  it('does not fetch when every watcher sets previewIntervalSec to 0', async () => {
    const fetched: number[] = [];
    const poller = new CameraIdlePoller({
      loadWatchers: async () => [
        watcher({
          deviceId: 1,
          cameraId: 9,
          config: { previewIntervalSec: 0 },
        }),
        watcher({
          deviceId: 2,
          cameraId: 9,
          config: { previewIntervalSec: 0 },
        }),
      ],
      fetchSnapshot: async (cameraId) => {
        fetched.push(cameraId);
        return Buffer.from('x');
      },
      remember: () => {},
    });

    await poller.tick(0);
    await poller.tick(10_000);
    assert.deepEqual(fetched, []);
  });

  it('treats omitted previewIntervalSec as a 2s poll', async () => {
    const fetched: number[] = [];
    const poller = new CameraIdlePoller({
      loadWatchers: async () => [watcher({ deviceId: 1, cameraId: 4 })],
      fetchSnapshot: async (cameraId) => {
        fetched.push(cameraId);
        return Buffer.from('x');
      },
      remember: () => {},
    });

    await poller.tick(0);
    assert.deepEqual(fetched, [4]);
    fetched.length = 0;
    await poller.tick(1999);
    assert.deepEqual(fetched, []);
    await poller.tick(2000);
    assert.deepEqual(fetched, [4]);
  });

  it('keeps the last frame when a fetch fails', async () => {
    const remembered: Buffer[] = [];
    let shouldFail = false;
    const poller = new CameraIdlePoller({
      loadWatchers: async () => [watcher({ deviceId: 1, cameraId: 4 })],
      fetchSnapshot: async () => {
        if (shouldFail) throw new Error('camera down');
        return Buffer.from('ok');
      },
      remember: (_cameraId, jpeg) => remembered.push(jpeg),
    });

    await poller.tick(0);
    assert.equal(remembered.length, 1);
    shouldFail = true;
    await poller.tick(2000);
    assert.equal(remembered.length, 1);
  });

  it('retries a failing camera on a doubling delay', async (t) => {
    t.mock.method(console, 'error', () => {});
    const fetched: number[] = [];
    const poller = new CameraIdlePoller({
      loadWatchers: async () => [watcher({ deviceId: 1, cameraId: 4 })],
      fetchSnapshot: async (cameraId) => {
        fetched.push(cameraId);
        throw new Error('Camera snapshot was empty');
      },
      remember: () => {},
    });

    await poller.tick(0);
    await poller.tick(2000);
    await poller.tick(4000);
    await poller.tick(5999);
    assert.equal(fetched.length, 2);
    await poller.tick(6000);
    assert.equal(fetched.length, 3);
  });

  it('caps the retry delay at a minute', async (t) => {
    t.mock.method(console, 'error', () => {});
    const fetchedAt: number[] = [];
    let now = 0;
    const poller = new CameraIdlePoller({
      loadWatchers: async () => [watcher({ deviceId: 1, cameraId: 4 })],
      fetchSnapshot: async () => {
        fetchedAt.push(now);
        throw new Error('Camera snapshot was empty');
      },
      remember: () => {},
    });

    for (now = 0; now <= 300_000; now += 1000) await poller.tick(now);
    const gaps = fetchedAt.slice(1).map((at, i) => at - fetchedAt[i]);
    assert.deepEqual(gaps.slice(-2), [60_000, 60_000]);
  });

  it('logs a failure once until its reason changes', async (t) => {
    const logged = t.mock.method(console, 'error', () => {});
    let reason = 'Camera snapshot was empty';
    const poller = new CameraIdlePoller({
      loadWatchers: async () => [watcher({ deviceId: 1, cameraId: 4 })],
      fetchSnapshot: async () => {
        throw new Error(reason);
      },
      remember: () => {},
    });

    await poller.tick(0);
    await poller.tick(2000);
    await poller.tick(6000);
    assert.equal(logged.mock.callCount(), 1);

    reason = "Camera's video streamer is not running";
    await poller.tick(14_000);
    assert.equal(logged.mock.callCount(), 2);
  });

  it('returns to its poll interval once a frame arrives', async (t) => {
    t.mock.method(console, 'error', () => {});
    t.mock.method(console, 'info', () => {});
    const fetched: number[] = [];
    let failing = true;
    const poller = new CameraIdlePoller({
      loadWatchers: async () => [
        watcher({
          deviceId: 1,
          cameraId: 4,
          config: { previewIntervalSec: 2 },
        }),
      ],
      fetchSnapshot: async (cameraId) => {
        fetched.push(cameraId);
        if (failing) throw new Error('camera down');
        return Buffer.from('ok');
      },
      remember: () => {},
    });

    await poller.tick(0);
    await poller.tick(2000);
    failing = false;
    await poller.tick(6000);
    fetched.length = 0;
    await poller.tick(7000);
    await poller.tick(8000);
    assert.deepEqual(fetched, [4]);
  });
});
