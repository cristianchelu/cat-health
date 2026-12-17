import type { DeviceSignalKey } from '../schemas/api/deviceSignals.ts';

/**
 * How successive readings of a signal relate: a `level` moves both ways, a
 * count `since_reset` only grows until the device's own counter is reset
 * (a scoop, a clean).
 */
export type SignalAccumulation = 'level' | 'since_reset';

/** What a number or an on/off value measures, where its kind and unit do not say. */
export type SignalQuantity =
  | 'battery'
  | 'signal_strength'
  | 'count'
  | 'occupancy'
  | 'running';

/**
 * What a signal is, beyond the value it carries: a reading of the job the
 * device does, a fault in it, or the state of the hardware itself.
 */
export type SignalMeaning =
  | { role: 'fault' }
  | {
      role: 'reading' | 'hardware';
      accumulation?: SignalAccumulation;
      quantity?: SignalQuantity;
    };

/**
 * One meaning per signal key, for whoever mirrors signals outside the app. A
 * provider that reports a key is saying its signal means this.
 */
export const SIGNAL_MEANINGS: Record<DeviceSignalKey, SignalMeaning> = {
  offline: { role: 'hardware' },
  last_seen: { role: 'hardware' },
  pump_fault: { role: 'fault' },
  bowl_missing: { role: 'fault' },
  water_level: { role: 'reading', accumulation: 'level' },
  water_freshness: { role: 'reading', accumulation: 'level' },
  filter_life: { role: 'reading', accumulation: 'level' },
  feeder_fill: { role: 'reading', accumulation: 'level' },
  pet_present: { role: 'reading', quantity: 'occupancy' },
  dispensing: { role: 'reading', quantity: 'running' },
  last_refreshed: { role: 'reading' },
  battery: { role: 'hardware', accumulation: 'level', quantity: 'battery' },
  signal_strength: {
    role: 'hardware',
    accumulation: 'level',
    quantity: 'signal_strength',
  },
  recognition: { role: 'reading' },
  waste_since_scoop: { role: 'reading', accumulation: 'since_reset' },
  litter_remaining: { role: 'reading', accumulation: 'level' },
  deep_clean: { role: 'reading', accumulation: 'level' },
  visits_since_clean: {
    role: 'reading',
    accumulation: 'since_reset',
    quantity: 'count',
  },
  storage: { role: 'hardware', accumulation: 'level' },
  recording: { role: 'reading' },
  desiccant: { role: 'reading', accumulation: 'level' },
  drum_liner: { role: 'reading', accumulation: 'level' },
  deodorizer: { role: 'reading', accumulation: 'level' },
  device_fault: { role: 'fault' },
  door_fault: { role: 'fault' },
  food_jam: { role: 'fault' },
  bin_missing: { role: 'fault' },
  video_fault: { role: 'fault' },
};
