import type { Kysely } from 'kysely';
import {
  DEVICE_SIGNAL_KEYS,
  type DeviceSignal,
  type DeviceType,
  type SignalDisplay,
} from 'shared';
import type { Database } from '../../database/index.ts';
import { getDepositsSinceScoop } from './depositsSinceScoop.ts';

/** Deposit track length on a device card. */
const DEPOSIT_PIP_SLOTS = 8;

/**
 * Attach the deposit breakdown to the waste signal of every litterbox in
 * `devices`, in place.
 *
 * The box weighs its waste but cannot say what produced it, so the pips come
 * from the event log. Devices with no waste sensor still get the signal, with
 * the summed elimination weight standing in for the reading.
 */
export async function attachLitterboxDeposits(
  db: Kysely<Database>,
  devices: readonly {
    id: number;
    type: DeviceType;
    signals?: DeviceSignal[];
  }[],
): Promise<void> {
  const litterboxes = devices.filter((device) => device.type === 'litterbox');
  if (litterboxes.length === 0) return;

  const deposits = await getDepositsSinceScoop(
    db,
    litterboxes.map((device) => device.id),
  );

  for (const device of litterboxes) {
    const entry = deposits.get(device.id);
    if (!entry) continue;

    /* Overflow past the track is shown as the most recent deposits. What a
     * 10-plus visit box should look like is still an open design question. */
    const display: SignalDisplay = {
      kind: 'pips',
      of: DEPOSIT_PIP_SLOTS,
      pips: entry.pips.slice(-DEPOSIT_PIP_SLOTS),
    };

    const signals = device.signals ?? [];
    const waste = signals.find(
      (signal) => signal.key === DEVICE_SIGNAL_KEYS.WASTE_SINCE_SCOOP,
    );
    if (waste) {
      waste.display = display;
      continue;
    }

    signals.push({
      key: DEVICE_SIGNAL_KEYS.WASTE_SINCE_SCOOP,
      label_key: `devices.signals.${DEVICE_SIGNAL_KEYS.WASTE_SINCE_SCOOP}`,
      value: { kind: 'number', value: Math.round(entry.weight), unit: 'g' },
      display,
      icon: 'waste',
      category: 'primary',
    });
    device.signals = signals;
  }
}
