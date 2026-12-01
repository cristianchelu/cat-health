import {
  orientFrame,
  type CameraView,
} from '../devices/cameraPreview/cameraView.ts';
import type { Camera } from '../devices/types.ts';
import type { MediaManager, PendingMedia } from './MediaManager.ts';

export interface SnapshotSchedule {
  /** Seconds between frames; 0 takes a single frame. */
  intervalSec: number;
  /** Seconds from the start of the capture to its first frame. */
  firstFrameDelaySec: number;
}

/**
 * The snapshots of one activity: the loop that takes them and the frames it has
 * taken so far. The timers live here and nowhere else, so whoever holds a
 * capture can always end its loop.
 */
export class SnapshotCapture {
  readonly schedule: SnapshotSchedule;
  readonly frames: PendingMedia[] = [];
  private readonly takeSnapshot: () => Promise<PendingMedia | undefined>;
  private firstFrameTimer?: ReturnType<typeof setTimeout>;
  private intervalTimer?: ReturnType<typeof setInterval>;
  private frameInFlight?: Promise<void>;

  constructor(
    takeSnapshot: () => Promise<PendingMedia | undefined>,
    schedule: SnapshotSchedule,
  ) {
    this.takeSnapshot = takeSnapshot;
    this.schedule = schedule;
  }

  start(): void {
    const { intervalSec, firstFrameDelaySec } = this.schedule;
    this.firstFrameTimer = setTimeout(
      () => {
        this.takeFrame();
        if (intervalSec <= 0) return;
        this.intervalTimer = setInterval(
          () => this.takeFrame(),
          intervalSec * 1000,
        );
      },
      Math.max(0, firstFrameDelaySec) * 1000,
    );
  }

  /** Ends the loop. The frames taken so far stay, for an event to claim. */
  stop(): void {
    clearTimeout(this.firstFrameTimer);
    clearInterval(this.intervalTimer);
  }

  /** Resolves once a frame that is being taken, if any, is in `frames`. */
  async settled(): Promise<void> {
    await this.frameInFlight;
  }

  /** Ends the loop and deletes every frame it took. */
  async discard(): Promise<void> {
    this.stop();
    await this.settled();
    await Promise.all(this.frames.splice(0).map((frame) => frame.cleanup()));
  }

  /** A camera slower than the interval drops ticks rather than queueing them. */
  private takeFrame(): void {
    if (this.frameInFlight) return;
    this.frameInFlight = this.takeSnapshot()
      .then((frame) => {
        if (frame) this.frames.push(frame);
      })
      .catch((error) => {
        console.error('[SnapshotCapture] Failed to take a frame:', error);
      })
      .finally(() => {
        this.frameInFlight = undefined;
      });
  }
}

/**
 * One frame from `camera` as the device shows it, staged as a JPEG for an
 * event to claim. Undefined when the camera had no frame to give.
 */
export async function takeCameraSnapshot(
  camera: Camera,
  view: CameraView,
  mediaManager: Pick<MediaManager, 'createPendingMedia'>,
): Promise<PendingMedia | undefined> {
  const frame = await camera.getSnapshotBuffer();
  if (!frame) return undefined;

  const pipeline = await orientFrame(frame, view);
  const staged = await mediaManager.createPendingMedia('jpg', {});
  try {
    const { width, height } = await pipeline.jpeg().toFile(staged.path);
    return { ...staged, metadata: { width, height } };
  } catch (error) {
    await staged.cleanup();
    throw error;
  }
}
