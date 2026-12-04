import type { Kysely } from 'kysely';
import type {
  DeviceControlsDTO,
  DeviceSignal,
  DeviceStatus,
  DeviceType,
} from 'shared';
import type { Database } from '../../database/index.ts';
import type { Device } from '../../database/types/DeviceTable.ts';
import { attachLitterboxDeposits } from '../litterbox/depositsSignal.ts';
import type { DevicePresence } from './DevicePresence.ts';
import { loadReachableDevices } from './deviceEnablement.ts';
import { collectDeviceSignals } from './deviceSignals.ts';
import type { DeviceController } from './types.ts';

export interface DeviceStatusReading {
  id: number;
  name: string;
  type: DeviceType;
  status: DeviceStatus;
  lastSeenMs: number | null;
  signals: DeviceSignal[];
  /** What can be written to it, with the values it last reported. */
  controls?: DeviceControlsDTO;
}

export interface DeviceStatusSources {
  presence: Pick<DevicePresence, 'getSnapshot'>;
  /** The device's live controller, or undefined when nothing can hand one out. */
  getController: (device: Device) => DeviceController | undefined;
  now: number;
  onControllerError: (deviceId: number, error: unknown) => void;
  /** Reads the controls off a live controller; left out when they are not wanted. */
  viewControls?: (
    controller: DeviceController,
  ) => DeviceControlsDTO | undefined;
}

/**
 * Every reachable device with the status and signals the devices list shows:
 * what `collectDeviceSignals` reads, then the litterbox deposits.
 */
export async function loadDeviceStatuses(
  db: Kysely<Database>,
  sources: DeviceStatusSources,
): Promise<DeviceStatusReading[]> {
  const devices = await loadReachableDevices(db);
  const readings = await Promise.all(
    devices.map(async (device): Promise<DeviceStatusReading> => {
      const { viewControls } = sources;
      let controls: DeviceControlsDTO | undefined;
      const reading = await collectDeviceSignals(device, {
        presence: sources.presence,
        getController: () => sources.getController(device),
        now: sources.now,
        readController: viewControls
          ? (controller) => {
              controls = viewControls(controller);
            }
          : undefined,
        onControllerError: (error) =>
          sources.onControllerError(device.id, error),
      });
      return {
        id: device.id,
        name: device.name,
        type: device.type,
        ...reading,
        ...(controls ? { controls } : {}),
      };
    }),
  );

  await attachLitterboxDeposits(db, readings);
  return readings;
}
