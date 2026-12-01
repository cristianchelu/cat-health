import {
  DEVICE_SIGNAL_KEYS,
  deviceAttentionTone,
  scoreDeviceSignal,
  type DeviceSignal,
  type DeviceSignalKey,
} from 'shared';
import type { DeviceStatusReading } from '../../deviceStatus.ts';
import { rounded, TIMESTAMP, type HaEntity } from './entities.ts';

/**
 * What each signal is called in Home Assistant. `null` leaves a signal out:
 * being offline is said by availability, not by an entity.
 */
const SIGNAL_NAMES: Record<DeviceSignalKey, string | null> = {
  offline: null,
  last_seen: 'Last seen',
  pump_flow: 'Pump',
  bowl_missing: 'Bowl',
  water_level: 'Water level',
  water_freshness: 'Water freshness',
  filter_life: 'Filter life',
  feeder_fill: 'Food level',
  last_refreshed: 'Last refreshed',
  battery: 'Battery',
  signal_strength: 'Signal strength',
  recognition: 'Recognition',
  waste_since_scoop: 'Waste since scoop',
  litter_remaining: 'Litter remaining',
  deep_clean: 'Deep clean',
  visits_since_clean: 'Visits since clean',
  storage: 'Storage',
  recording: 'Recording',
};

/** Signals that describe the hardware and not what it looks after. */
const DIAGNOSTIC_KEYS: ReadonlySet<string> = new Set([
  DEVICE_SIGNAL_KEYS.LAST_SEEN,
  DEVICE_SIGNAL_KEYS.BATTERY,
  DEVICE_SIGNAL_KEYS.SIGNAL_STRENGTH,
]);

/** Text signals that are a fault, and the word that means it is present. */
const FAULT_WORDS: Record<string, string> = {
  [DEVICE_SIGNAL_KEYS.PUMP_FLOW]: 'pump_error',
  [DEVICE_SIGNAL_KEYS.BOWL_MISSING]: 'bowl_removed',
};

/** For a number whose signal does not say how precisely it is worth showing. */
const DEFAULT_DECIMALS = 2;

const ON = 'ON';
const OFF = 'OFF';

const isSignalKey = (key: string): key is DeviceSignalKey =>
  key in SIGNAL_NAMES;

const wordOf = (textKey: string): string =>
  textKey.slice(textKey.lastIndexOf('.') + 1);

function signalReading(
  signal: DeviceSignal,
): Pick<HaEntity, 'platform' | 'config' | 'value'> | null {
  const { value, key } = signal;
  if (value.kind === 'none') return null;
  if (value.kind === 'timestamp') {
    return { platform: 'sensor', config: TIMESTAMP, value: value.value };
  }
  if (value.kind === 'days') {
    return {
      platform: 'sensor',
      config: { device_class: 'duration', unit_of_measurement: 'd' },
      value: rounded(value.value, 1),
    };
  }
  if (value.kind === 'percent') {
    const battery = key === DEVICE_SIGNAL_KEYS.BATTERY;
    return {
      platform: 'sensor',
      config: {
        unit_of_measurement: '%',
        state_class: 'measurement',
        ...(battery ? { device_class: 'battery' } : {}),
      },
      value: rounded(value.value, 1),
    };
  }
  if (value.kind === 'number') {
    const strength = key === DEVICE_SIGNAL_KEYS.SIGNAL_STRENGTH;
    return {
      platform: 'sensor',
      config: {
        state_class: 'measurement',
        ...(value.unit ? { unit_of_measurement: value.unit } : {}),
        ...(strength && value.unit === 'dBm'
          ? { device_class: 'signal_strength' }
          : {}),
      },
      value: rounded(value.value, value.decimals ?? DEFAULT_DECIMALS),
    };
  }
  const word = wordOf(value.key);
  const faultWord = FAULT_WORDS[key];
  if (faultWord !== undefined) {
    return {
      platform: 'binary_sensor',
      config: { device_class: 'problem' },
      value: word === faultWord ? ON : OFF,
    };
  }
  return { platform: 'sensor', config: {}, value: word };
}

function attentionEntities(signals: readonly DeviceSignal[]): HaEntity[] {
  const tone = deviceAttentionTone(signals);
  const reasons = signals
    .filter((signal) => scoreDeviceSignal(signal).tone !== 'calm')
    .map((signal) => signal.key);
  return [
    {
      key: 'attention',
      platform: 'binary_sensor',
      name: 'Needs attention',
      config: { device_class: 'problem' },
      value: tone ? ON : OFF,
      attributes: { reasons },
      alwaysAvailable: true,
    },
    {
      key: 'attention_level',
      platform: 'sensor',
      name: 'Attention level',
      config: { device_class: 'enum', options: ['ok', 'soon', 'now'] },
      value: tone ?? 'ok',
      alwaysAvailable: true,
    },
  ];
}

/** The picture the device's camera last showed, published as raw JPEG bytes. */
export function cameraEntity(topic: string): HaEntity {
  return {
    key: 'camera',
    platform: 'camera',
    name: 'Camera',
    config: { topic },
  };
}

/**
 * The entities a device is announced with: whether it needs attention, then
 * one per signal its controller reports. Two signals sharing a metric (a
 * feeder with two bowls) are numbered in the order they arrive.
 */
export function deviceEntities(reading: DeviceStatusReading): HaEntity[] {
  const entities = attentionEntities(reading.signals);
  const seen = new Map<string, number>();

  for (const signal of reading.signals) {
    if (!isSignalKey(signal.key)) continue;
    const name = SIGNAL_NAMES[signal.key];
    const read = signalReading(signal);
    if (name === null || read === null) continue;

    const nth = (seen.get(signal.key) ?? 0) + 1;
    seen.set(signal.key, nth);
    const diagnostic = DIAGNOSTIC_KEYS.has(signal.key);

    entities.push({
      key: nth === 1 ? signal.key : `${signal.key}_${nth}`,
      name: nth === 1 ? name : `${name} ${nth}`,
      platform: read.platform,
      config: {
        ...read.config,
        ...(diagnostic ? { entity_category: 'diagnostic' } : {}),
      },
      value: read.value,
      alwaysAvailable: signal.key === DEVICE_SIGNAL_KEYS.LAST_SEEN,
    });
  }
  return entities;
}
