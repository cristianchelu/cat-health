import type { Kysely } from 'kysely';
import type { Database } from '../../../database/index.ts';
import { isCamera } from '../types.ts';
import type { DeviceDirectory } from '../types.ts';
import { CameraPreviewCache, type CachedFrame } from './CameraPreviewCache.ts';
import { CameraIdlePoller } from './CameraIdlePoller.ts';
import {
  composeAtlas,
  EMPTY_ATLAS_LAYOUT,
  renderPreviewCell,
  renderPreviewFrame,
  type AtlasLayout,
  type AtlasResult,
  type AtlasCellInput,
} from './composeAtlas.ts';
import {
  loadPreviewWatchers,
  type PreviewWatcher,
} from './loadPreviewWatchers.ts';

export type CameraPreviewDirectory = DeviceDirectory;

/**
 * Last-frame cache, idle poller, and on-demand atlas. The compositor never
 * fetches — it peeks the cache and applies each watcher's ROI.
 */
export class CameraPreviewService {
  readonly cache: CameraPreviewCache;
  private readonly db: Kysely<Database>;
  private readonly directory: CameraPreviewDirectory;
  private readonly poller: CameraIdlePoller;
  private readonly fetching = new Map<
    number,
    Promise<CachedFrame | undefined>
  >();
  private composed:
    | { key: number; result: AtlasResult }
    | { key: number; result: undefined }
    | undefined;

  constructor(
    db: Kysely<Database>,
    directory: CameraPreviewDirectory,
    cache: CameraPreviewCache = new CameraPreviewCache(),
  ) {
    this.db = db;
    this.directory = directory;
    this.cache = cache;
    this.poller = new CameraIdlePoller({
      loadWatchers: () => loadPreviewWatchers(this.db, this.directory),
      fetchSnapshot: (cameraId) => this.fetchSnapshot(cameraId),
      remember: (cameraId, jpeg) => this.remember(cameraId, jpeg),
    });
  }

  start(): void {
    this.poller.start();
  }

  stop(): void {
    this.poller.stop();
  }

  remember(cameraId: number, jpeg: Buffer): void {
    this.cache.remember(cameraId, jpeg);
    this.composed = undefined;
  }

  forget(cameraId: number): void {
    this.cache.forget(cameraId);
    this.composed = undefined;
  }

  async getLayout(): Promise<AtlasLayout> {
    const atlas = await this.getAtlas();
    return atlas?.layout ?? EMPTY_ATLAS_LAYOUT;
  }

  async getAtlas(): Promise<AtlasResult | undefined> {
    const inputs = await this.atlasInputs();
    const key = inputs.reduce(
      (hash, cell) => hash + cell.deviceId * 33 + cell.capturedAt,
      0,
    );
    if (this.composed?.key === key) return this.composed.result;

    const result = inputs.length === 0 ? undefined : await composeAtlas(inputs);
    this.composed = { key, result };
    return result;
  }

  async getThumbnail(deviceId: number): Promise<Buffer | undefined> {
    const watchers = await loadPreviewWatchers(this.db, this.directory);
    const preview = await this.previewInput(deviceId, watchers);
    if (!preview) return undefined;
    if (!preview.watched) return preview.input.jpeg;
    return renderPreviewCell(preview.input);
  }

  /**
   * What each listed device shows, as `getThumbnail` frames it but whole and
   * up to `maxEdgePx`. Devices without a camera, or whose frame fails, are
   * left out.
   */
  async getFrames(
    deviceIds: readonly number[],
    maxEdgePx: number,
  ): Promise<Map<number, Buffer>> {
    const watchers = await loadPreviewWatchers(this.db, this.directory);
    const rendered = await Promise.all(
      deviceIds.map(async (deviceId): Promise<[number, Buffer] | undefined> => {
        try {
          const preview = await this.previewInput(deviceId, watchers);
          if (!preview) return undefined;
          const frame = await renderPreviewFrame(preview.input, maxEdgePx);
          return [deviceId, frame];
        } catch (error) {
          console.error(
            `[CameraPreviewService] no frame for device ${deviceId}:`,
            error,
          );
          return undefined;
        }
      }),
    );
    return new Map(rendered.filter((entry) => entry !== undefined));
  }

  /**
   * A watching device's camera frame with its ROI, or a camera's own frame
   * whole. `watched` says which, since a bare camera has no ROI to apply.
   */
  private async previewInput(
    deviceId: number,
    watchers: readonly PreviewWatcher[],
  ): Promise<{ input: AtlasCellInput; watched: boolean } | undefined> {
    const watcher = watchers.find((entry) => entry.deviceId === deviceId);
    if (!watcher) {
      const controller = await this.directory.instantiateController(deviceId);
      if (!controller || !isCamera(controller)) return undefined;
    }
    const frame = await this.peekOrFetch(watcher?.cameraId ?? deviceId);
    if (!frame) return undefined;
    return {
      input: {
        deviceId,
        jpeg: frame.jpeg,
        capturedAt: frame.capturedAt,
        crop: watcher?.crop,
        rotate: watcher?.rotate,
      },
      watched: watcher !== undefined,
    };
  }

  /** One fetch per camera at a time: devices watching the same camera share it. */
  private peekOrFetch(cameraId: number) {
    const peeked = this.cache.peek(cameraId);
    if (peeked) return Promise.resolve(peeked);
    const pending = this.fetching.get(cameraId);
    if (pending) return pending;
    const fetched = this.fetchSnapshot(cameraId)
      .then((jpeg) => {
        if (!jpeg) return undefined;
        this.remember(cameraId, jpeg);
        return this.cache.peek(cameraId);
      })
      .finally(() => this.fetching.delete(cameraId));
    this.fetching.set(cameraId, fetched);
    return fetched;
  }

  private async atlasInputs(): Promise<AtlasCellInput[]> {
    const watchers = await loadPreviewWatchers(this.db, this.directory);
    const inputs: AtlasCellInput[] = [];
    for (const watcher of watchers) {
      const frame = this.cache.peek(watcher.cameraId);
      if (!frame) continue;
      inputs.push({
        deviceId: watcher.deviceId,
        jpeg: frame.jpeg,
        capturedAt: frame.capturedAt,
        crop: watcher.crop,
        rotate: watcher.rotate,
      });
    }
    return inputs;
  }

  private async fetchSnapshot(cameraId: number): Promise<Buffer | undefined> {
    const controller = await this.directory.instantiateController(cameraId);
    if (!controller || !isCamera(controller)) return undefined;
    return controller.getSnapshotBuffer();
  }
}
