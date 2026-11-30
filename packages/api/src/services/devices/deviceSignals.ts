import type { DeviceSignal, DeviceStatus } from 'shared';
import type { DevicePresence } from './DevicePresence.ts';
import { isDeviceReachable } from './deviceEnablement.ts';
import { presenceSignals } from './presenceSignals.ts';
import type { DeviceController } from './types.ts';

export interface DeviceSignalSources {
  presence: Pick<DevicePresence, 'getSnapshot'>;
  /** The device's live controller, or undefined when nothing can hand one out. */
  getController: () => DeviceController | undefined;
  now: number;
  /**
   * Whatever else the caller reads off the controller, run before its signals
   * and inside the same failure boundary, so a throw here marks the device
   * `error` exactly as a controller that failed to load does.
   */
  readController?: (controller: DeviceController) => void;
  onControllerError: (error: unknown) => void;
}

export interface DeviceSignalReading {
  status: DeviceStatus;
  lastSeenMs: number | null;
  signals: DeviceSignal[];
}

/**
 * A device's status, last-seen time and signals: presence first, then what its
 * controller adds. A controller that throws leaves the device in `error` with
 * the presence signals alone.
 */
export async function collectDeviceSignals(
  device: {
    id: number;
    enabled: number | boolean;
    account_enabled: number | boolean;
  },
  sources: DeviceSignalSources,
): Promise<DeviceSignalReading> {
  const snapshot = await sources.presence.getSnapshot(device.id);
  const { lastSeenMs } = snapshot;

  // A device nobody is dialling has no connectivity story: its status and
  // last-seen time keep their last honest reading, but leaving `signals` to
  // `presenceSignals` would dress that stale reading up as an OFFLINE alarm
  // the user raised on themselves.
  if (!isDeviceReachable(device)) {
    return { status: snapshot.status, lastSeenMs, signals: [] };
  }

  let status = snapshot.status;
  const providerSignals: DeviceSignal[] = [];

  try {
    const controller = sources.getController();
    if (controller) {
      sources.readController?.(controller);
    }
    if (controller?.getSignals) {
      providerSignals.push(...controller.getSignals());
    }
  } catch (error) {
    status = 'error';
    sources.onControllerError(error);
  }

  return {
    status,
    lastSeenMs,
    signals: [
      ...presenceSignals(
        status,
        lastSeenMs != null ? new Date(lastSeenMs) : null,
        sources.now,
      ),
      ...providerSignals,
    ],
  };
}
