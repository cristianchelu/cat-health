import {
  coalesceCameraPollIntervals,
  previewPollIntervalMs,
} from './previewConfig.ts';
import type { PreviewWatcher } from './loadPreviewWatchers.ts';

const FETCH_CONCURRENCY = 2;
/** The longest a failing camera waits between attempts. */
const MAX_BACKOFF_MS = 60_000;

export type CameraIdlePollerDeps = {
  loadWatchers: () => Promise<PreviewWatcher[]>;
  fetchSnapshot: (cameraId: number) => Promise<Buffer | undefined>;
  remember: (cameraId: number, jpeg: Buffer) => void;
};

interface CameraFailure {
  count: number;
  message: string;
  retryAt: number;
}

/**
 * Fetches each camera at the tightest poll interval of its watchers.
 * Atlas composition does not live here.
 *
 * A camera that keeps failing is retried on a doubling delay up to
 * `MAX_BACKOFF_MS`, and its failure is logged when it starts, when its reason
 * changes and when it clears, rather than on every attempt.
 */
export class CameraIdlePoller {
  private readonly deps: CameraIdlePollerDeps;
  private readonly inFlight = new Set<number>();
  private readonly lastFetchAt = new Map<number, number>();
  private readonly failures = new Map<number, CameraFailure>();
  private timer: ReturnType<typeof setInterval> | undefined;
  private tickInFlight: Promise<void> | undefined;

  constructor(deps: CameraIdlePollerDeps) {
    this.deps = deps;
  }

  start(intervalMs = 250): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.tick();
    }, intervalMs);
    void this.tick();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
  }

  async tick(now = Date.now()): Promise<void> {
    if (this.tickInFlight) {
      await this.tickInFlight;
      return;
    }

    const work = this.runTick(now);
    this.tickInFlight = work;
    try {
      await work;
    } finally {
      if (this.tickInFlight === work) {
        this.tickInFlight = undefined;
      }
    }
  }

  private async runTick(now: number): Promise<void> {
    let watchers: PreviewWatcher[];
    try {
      watchers = await this.deps.loadWatchers();
    } catch (error) {
      console.error('[CameraIdlePoller] failed to load watchers:', error);
      return;
    }

    const intervals = coalesceCameraPollIntervals(
      watchers.map((watcher) => ({
        cameraId: watcher.cameraId,
        pollIntervalMs: previewPollIntervalMs(watcher.config),
      })),
    );

    const due: Array<[number, number]> = [];
    for (const [cameraId, intervalMs] of intervals) {
      if (this.isDue(cameraId, intervalMs, now))
        due.push([cameraId, intervalMs]);
    }

    await mapPool(due, FETCH_CONCURRENCY, ([cameraId, intervalMs]) =>
      this.fetchOne(cameraId, intervalMs, now),
    );
  }

  private isDue(cameraId: number, intervalMs: number, now: number): boolean {
    if (this.inFlight.has(cameraId)) return false;
    const failure = this.failures.get(cameraId);
    if (failure) return now >= failure.retryAt;
    const last = this.lastFetchAt.get(cameraId);
    return last == null || now - last >= intervalMs;
  }

  private async fetchOne(
    cameraId: number,
    intervalMs: number,
    now: number,
  ): Promise<void> {
    this.inFlight.add(cameraId);
    try {
      const jpeg = await this.deps.fetchSnapshot(cameraId);
      if (jpeg) this.deps.remember(cameraId, jpeg);
      this.recordSuccess(cameraId);
    } catch (error) {
      this.recordFailure(cameraId, intervalMs, now, error);
    } finally {
      this.lastFetchAt.set(cameraId, now);
      this.inFlight.delete(cameraId);
    }
  }

  private recordSuccess(cameraId: number): void {
    const failure = this.failures.get(cameraId);
    if (!failure) return;
    this.failures.delete(cameraId);
    console.info(
      `[CameraIdlePoller] snapshots recovered for camera ${cameraId} after ${failure.count} failed attempts`,
    );
  }

  private recordFailure(
    cameraId: number,
    intervalMs: number,
    now: number,
    error: unknown,
  ): void {
    const previous = this.failures.get(cameraId);
    const message = error instanceof Error ? error.message : String(error);
    const count = (previous?.count ?? 0) + 1;
    const delay = Math.min(intervalMs * 2 ** (count - 1), MAX_BACKOFF_MS);
    this.failures.set(cameraId, { count, message, retryAt: now + delay });
    if (previous?.message === message) return;
    console.error(
      `[CameraIdlePoller] snapshot failed for camera ${cameraId}; retrying with backoff:`,
      error,
    );
  }
}

async function mapPool<T>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  const queue = [...items];
  const workers = Array.from(
    { length: Math.min(concurrency, queue.length) },
    async () => {
      while (queue.length > 0) {
        const item = queue.shift();
        if (item === undefined) return;
        await worker(item);
      }
    },
  );
  await Promise.all(workers);
}
