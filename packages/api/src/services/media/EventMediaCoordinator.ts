import type { Kysely } from 'kysely';
import { isDeviceStatusEventType } from '../../domain/events.ts';
import type { Database } from '../../database/index.ts';
import type { DeviceCameraConfig } from '../../database/types/DeviceCameraTable.ts';
import type { EventType } from 'shared';
import type { DeviceDirectory, RecordingSource } from '../devices/types.ts';
import type {
  EventBus,
  ActivityStartEvent,
  ActivityEndEvent,
  DeviceEvent,
  DeviceMediaReadyEvent,
} from '../devices/EventBus.ts';
import type { MediaManager } from './MediaManager.ts';
import { SnapshotCapture, type SnapshotSchedule } from './SnapshotCapture.ts';

/** How long a finished capture's frames wait for the event that claims them. */
export const PENDING_TTL_MS = 5 * 60 * 1000;

/** An activity still being captured after this long is taken to have ended. */
export const MAX_CAPTURE_MS = 10 * 60 * 1000;

interface TrackedCapture {
  capture: SnapshotCapture;
  /** Fires `hold` while the capture runs, then discards it once it is held. */
  deadline: ReturnType<typeof setTimeout>;
}

function getEventEndTime(event: DeviceEvent): Date {
  const data = event.data as { duration?: number };
  const durationSeconds =
    typeof data?.duration === 'number' ? data.duration : 120;
  return new Date(event.timestamp.getTime() + durationSeconds * 1000);
}

function getSnapshotTransforms(config: DeviceCameraConfig | null) {
  if (!config) return undefined;
  return {
    crop: config.crop,
    rotate: config.rotate,
  };
}

export class EventMediaCoordinator {
  private db: Kysely<Database>;
  private eventBus: EventBus;
  private mediaManager: MediaManager;
  private directory: DeviceDirectory;
  private captures = new Map<number, TrackedCapture>();
  /** In-flight activity.start setup work; `handleDeviceEvent` awaits this so the capture is tracked. */
  private snapshotWorkByDevice = new Map<number, Promise<void>>();
  private recordingTimeouts = new Set<ReturnType<typeof setTimeout>>();
  private onActivityStartBound: (event: ActivityStartEvent) => void;
  private onActivityEndBound: (event: ActivityEndEvent) => void;
  private onDeviceEventBound: (event: DeviceEvent) => void;

  constructor(
    db: Kysely<Database>,
    eventBus: EventBus,
    mediaManager: MediaManager,
    directory: DeviceDirectory,
  ) {
    this.db = db;
    this.eventBus = eventBus;
    this.mediaManager = mediaManager;
    this.directory = directory;
    this.onActivityStartBound = this.onActivityStart.bind(this);
    this.onActivityEndBound = this.onActivityEnd.bind(this);
    this.onDeviceEventBound = this.onDeviceEvent.bind(this);
  }

  async initialize(): Promise<void> {
    this.eventBus.subscribe(
      'device.activity.start',
      this.onActivityStartBound as (e: unknown) => void,
    );
    this.eventBus.subscribe(
      'device.activity.end',
      this.onActivityEndBound as (e: unknown) => void,
    );
    this.eventBus.subscribe(
      'device.event',
      this.onDeviceEventBound as (e: unknown) => void,
    );
  }

  async shutdown(): Promise<void> {
    this.eventBus.removeListener(
      'device.activity.start',
      this.onActivityStartBound as (e: unknown) => void,
    );
    this.eventBus.removeListener(
      'device.activity.end',
      this.onActivityEndBound as (e: unknown) => void,
    );
    this.eventBus.removeListener(
      'device.event',
      this.onDeviceEventBound as (e: unknown) => void,
    );
    for (const id of this.recordingTimeouts) {
      clearTimeout(id);
    }
    this.recordingTimeouts.clear();
    await Promise.all(
      [...this.captures.keys()].map((deviceId) =>
        this.take(deviceId)?.discard(),
      ),
    );
    this.snapshotWorkByDevice.clear();
  }

  /**
   * Puts a running capture in the device's slot and discards the one it
   * replaces. The swap is synchronous, so two activities starting together
   * cannot both find the slot empty and leave one capture untracked.
   */
  private track(deviceId: number, capture: SnapshotCapture): void {
    void this.take(deviceId)?.discard();
    this.captures.set(deviceId, {
      capture,
      deadline: setTimeout(() => this.hold(deviceId), MAX_CAPTURE_MS),
    });
  }

  /**
   * Removes the device's capture and stops it. Nothing else takes a capture
   * out of the map, so none can leave it with its loop still running.
   */
  private take(deviceId: number): SnapshotCapture | undefined {
    const tracked = this.captures.get(deviceId);
    if (!tracked) return undefined;

    this.captures.delete(deviceId);
    clearTimeout(tracked.deadline);
    tracked.capture.stop();
    return tracked.capture;
  }

  /** Stops the device's capture and keeps its frames for PENDING_TTL_MS. */
  private hold(deviceId: number): void {
    const tracked = this.captures.get(deviceId);
    if (!tracked) return;

    tracked.capture.stop();
    clearTimeout(tracked.deadline);
    tracked.deadline = setTimeout(
      () => void this.take(deviceId)?.discard(),
      PENDING_TTL_MS,
    );
  }

  private beginTrackedSnapshotWork(
    deviceId: number,
    work: Promise<void>,
  ): void {
    this.snapshotWorkByDevice.set(deviceId, work);
    work.finally(() => {
      if (this.snapshotWorkByDevice.get(deviceId) === work) {
        this.snapshotWorkByDevice.delete(deviceId);
      }
    });
    work.catch((err) => {
      console.error('[EventMediaCoordinator] activity.start error:', err);
    });
  }

  private async getLinkConfig(
    deviceId: number,
  ): Promise<{ cameraId: number; config: DeviceCameraConfig | null } | null> {
    const row = await this.db
      .selectFrom('device_camera')
      .where('device_id', '=', deviceId)
      .select(['camera_id', 'config'])
      .executeTakeFirst();
    if (!row) return null;
    return {
      cameraId: row.camera_id,
      config: row.config as DeviceCameraConfig | null,
    };
  }

  private onActivityStart(event: ActivityStartEvent): void {
    this.beginTrackedSnapshotWork(
      event.deviceId,
      this.startActivityCapture(event.deviceId, event.timestamp),
    );
  }

  private onActivityEnd(event: ActivityEndEvent): void {
    this.hold(event.deviceId);
  }

  /**
   * Runs the activity.start snapshot pipeline. Returned promise is tracked so
   * `handleDeviceEvent` can await it before taking the capture.
   */
  private async startActivityCapture(
    deviceId: number,
    timestamp: Date,
  ): Promise<void> {
    const link = await this.getLinkConfig(deviceId);
    if (!link) return;

    const acquisitionTypes = link.config?.acquisitionTypes ?? ['snapshot'];
    if (!acquisitionTypes.includes('snapshot')) return;

    const camera = await this.directory.getLinkedCamera(deviceId);
    if (!camera) return;

    const transforms = getSnapshotTransforms(link.config);
    const schedule: SnapshotSchedule = {
      intervalSec: link.config?.snapshot?.intervalSec ?? 0,
      firstFrameDelaySec: link.config?.snapshot?.firstFrameDelaySec ?? 0,
    };
    const capture = new SnapshotCapture(
      () =>
        camera.captureSnapshot({
          // A lone frame carries the activity's start, a timelapse frame its
          // own moment.
          timestamp: schedule.intervalSec > 0 ? new Date() : timestamp,
          ...transforms,
        }),
      schedule,
    );
    capture.start();
    this.track(deviceId, capture);
  }

  private onDeviceEvent(event: DeviceEvent): void {
    this.handleDeviceEvent(event).catch((err) => {
      console.error('[EventMediaCoordinator] device.event error:', err);
    });
  }

  private publishMediaReady(
    event: DeviceEvent,
    linkedMediaIds: number[],
  ): void {
    const mediaReadyEvent: DeviceMediaReadyEvent = {
      deviceId: event.deviceId,
      eventId: event.eventId,
      type: event.type,
      timestamp: event.timestamp,
      mediaReady: true,
      linkedMediaIds,
    };

    this.eventBus.publish('device.event.media_ready', mediaReadyEvent);
  }

  /** Moves a capture's frames into the media tree as the event's snapshots. */
  private async linkFrames(
    event: DeviceEvent,
    capture: SnapshotCapture,
  ): Promise<void> {
    const { intervalSec, firstFrameDelaySec } = capture.schedule;
    const linkedMediaIds: number[] = [];
    try {
      for (const [i, frame] of capture.frames.entries()) {
        const relation = i === 0 ? 'snapshot' : 'timelapse';
        const captureOffsetSec =
          firstFrameDelaySec + i * (intervalSec > 0 ? intervalSec : 0);
        const metadata = {
          ...frame.metadata,
          frameIndex: i,
          captureOffsetSec,
          ...(i === 0 ? { intervalSec, firstFrameDelaySec } : {}),
        };

        const media = await this.mediaManager.persistMedia(frame.path, {
          metadata,
          mimeType: 'image/jpeg',
        });
        await this.mediaManager.linkMediaToEvent(
          media.id,
          event.eventId,
          relation,
        );
        linkedMediaIds.push(media.id);
      }

      if (linkedMediaIds.length > 0) {
        this.publishMediaReady(event, linkedMediaIds);
      }
    } catch (err) {
      console.error(
        '[EventMediaCoordinator] Failed to persist snapshot frames:',
        err,
      );
      await capture.discard();
    }
  }

  private async handleDeviceEvent(event: DeviceEvent): Promise<void> {
    if (isDeviceStatusEventType(event.type)) {
      return;
    }

    const { deviceId, eventId, timestamp } = event;

    // A capture already in place is the event's own. With none there, an
    // activity that began just before the event may still be setting one up.
    let capture = this.take(deviceId);
    if (!capture) {
      await this.snapshotWorkByDevice.get(deviceId);
      capture = this.take(deviceId);
    }
    await capture?.settled();

    const link = await this.getLinkConfig(deviceId);
    const acquisitionTypes = link?.config?.acquisitionTypes ?? ['snapshot'];

    if (capture && link && acquisitionTypes.includes('snapshot')) {
      await this.linkFrames(event, capture);
    } else {
      await capture?.discard();
    }

    // Schedule recording fetch (with delay)
    if (!link || !acquisitionTypes.includes('recording')) return;

    const cameraController = await this.directory.instantiateController(
      link.cameraId,
    );
    if (!cameraController || !('fetchRecording' in cameraController)) return;

    const recordingSource = cameraController as RecordingSource;
    const fetchDelay = (link.config?.fetchDelay ?? 0) * 1000;
    const startTime = timestamp;
    const endTime = getEventEndTime(event);
    const transforms = link.config
      ? {
          crop: link.config.crop,
          rotate: link.config.rotate,
        }
      : undefined;

    const timeoutId = setTimeout(() => {
      this.recordingTimeouts.delete(timeoutId);
      this.runRecordingFetch(
        recordingSource,
        eventId,
        startTime,
        endTime,
        event.type as EventType,
        transforms,
      ).catch((err) => {
        console.error('[EventMediaCoordinator] Recording fetch failed:', err);
      });
    }, fetchDelay);
    this.recordingTimeouts.add(timeoutId);
  }

  private async runRecordingFetch(
    camera: RecordingSource,
    eventId: number,
    startTime: Date,
    endTime: Date,
    eventType: EventType,
    transforms:
      | { crop?: DeviceCameraConfig['crop']; rotate?: number }
      | undefined,
  ): Promise<void> {
    try {
      const result = await camera.fetchRecording({
        startTime,
        endTime,
        eventType,
        transforms,
      });

      if (result.type === 'local') {
        const media = await this.mediaManager.persistMedia(
          result.pendingMedia.path,
          {
            metadata: result.pendingMedia.metadata,
            mimeType: result.mimeType,
          },
        );
        await this.mediaManager.linkMediaToEvent(
          media.id,
          eventId,
          'recording',
        );
        await result.pendingMedia.cleanup().catch(() => {});
      }
      // Future: handle result.type === 'remote'
    } catch (err) {
      console.error('[EventMediaCoordinator] fetchRecording error:', err);
      throw err;
    }
  }
}
