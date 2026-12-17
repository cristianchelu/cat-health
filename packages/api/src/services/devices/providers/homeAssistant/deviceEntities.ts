import {
  DEVICE_SIGNAL_KEYS,
  deviceAttentionTone,
  scoreDeviceSignal,
  SIGNAL_MEANINGS,
  type DeviceSignal,
  type DeviceSignalKey,
  type SignalIcon,
  type SignalMeaning,
  type SignalValue,
} from 'shared';
import type { DeviceStatusReading } from '../../deviceStatus.ts';
import { englishText } from './englishNames.ts';
import {
  rounded,
  TIMESTAMP,
  type HaEntity,
  type HaUnreadEntity,
} from './entities.ts';

/** Signals Home Assistant says another way: being offline is availability, not an entity. */
const UNPUBLISHED: ReadonlySet<DeviceSignalKey> = new Set([
  DEVICE_SIGNAL_KEYS.OFFLINE,
]);

/** The Material Design icon each of the app's signal icons is drawn as. */
const SIGNAL_ICONS: Record<SignalIcon, string> = {
  water: 'mdi:water',
  drop: 'mdi:water-check',
  filter: 'mdi:air-filter',
  pump: 'mdi:pump',
  litter: 'mdi:grain',
  scoop: 'mdi:shovel',
  waste: 'mdi:emoticon-poop',
  clean: 'mdi:broom',
  food: 'mdi:food-drumstick',
  scale: 'mdi:scale',
  clock: 'mdi:clock-outline',
  battery: 'mdi:battery',
  signal: 'mdi:wifi',
  recognition: 'mdi:face-recognition',
  camera: 'mdi:cctv',
  alert: 'mdi:alert-circle-outline',
  check: 'mdi:check-circle-outline',
};

/** Device classes whose icon already follows the value (a draining battery), which a fixed icon would freeze. */
const LIVE_ICON_CLASSES: ReadonlySet<unknown> = new Set([
  'battery',
  'signal_strength',
  'problem',
]);

/** Signals that change often and are rarely wanted, added switched off. */
const OFF_BY_DEFAULT: ReadonlySet<DeviceSignalKey> = new Set([
  'signal_strength',
  'last_refreshed',
]);

const MASS_UNITS: ReadonlySet<string> = new Set(['g', 'kg']);
const VOLUME_UNITS: ReadonlySet<string> = new Set(['mL', 'ml', 'L']);

/** For a number whose signal does not say how precisely it is worth showing. */
const DEFAULT_DECIMALS = 2;

const ON = 'ON';
const OFF = 'OFF';

const isSignalKey = (key: string): key is DeviceSignalKey =>
  key in SIGNAL_MEANINGS;

const wordOf = (textKey: string): string =>
  textKey.slice(textKey.lastIndexOf('.') + 1);

/** A state word without the signal's name in front of it: `idle`, not `recording_idle`. */
function stateWord(signalKey: string, textKey: string): string {
  const word = wordOf(textKey);
  const prefix = `${signalKey}_`;
  return word.startsWith(prefix) ? word.slice(prefix.length) : word;
}

/** How Home Assistant's statistics should treat successive readings. */
function stateClass(meaning: SignalMeaning): Record<string, string> {
  if (meaning.role === 'fault' || !meaning.accumulation) return {};
  return {
    state_class:
      meaning.accumulation === 'since_reset'
        ? 'total_increasing'
        : 'measurement',
  };
}

/** A device class only where the value's unit or the signal's quantity settles it. */
function numberClass(
  meaning: SignalMeaning,
  unit: string | undefined,
): Record<string, string> {
  const quantity = meaning.role === 'fault' ? undefined : meaning.quantity;
  if (quantity === 'signal_strength' && unit === 'dBm') {
    return { device_class: 'signal_strength' };
  }
  if (unit && MASS_UNITS.has(unit)) return { device_class: 'weight' };
  if (unit && VOLUME_UNITS.has(unit)) return { device_class: 'volume' };
  return {};
}

/** The Home Assistant class an on/off signal is shown as. */
function binaryClass(meaning: SignalMeaning): string {
  if (meaning.role === 'fault') return 'problem';
  if (meaning.quantity === 'occupancy') return 'occupancy';
  if (meaning.quantity === 'running') return 'running';
  return 'power';
}

function signalReading(
  key: DeviceSignalKey,
  value: SignalValue,
  meaning: SignalMeaning,
): Pick<HaEntity, 'platform' | 'config' | 'value'> | null {
  if (value.kind === 'none') return null;
  if (value.kind === 'flag') {
    return {
      platform: 'binary_sensor',
      config: { device_class: binaryClass(meaning) },
      value: value.on ? ON : OFF,
    };
  }
  if (meaning.role === 'fault') return null;
  if (value.kind === 'timestamp') {
    return { platform: 'sensor', config: TIMESTAMP, value: value.value };
  }
  if (value.kind === 'days') {
    return {
      platform: 'sensor',
      config: {
        device_class: 'duration',
        unit_of_measurement: 'd',
        ...stateClass(meaning),
      },
      value: rounded(value.value, 1),
    };
  }
  if (value.kind === 'percent') {
    return {
      platform: 'sensor',
      config: {
        unit_of_measurement: '%',
        ...stateClass(meaning),
        ...(meaning.quantity === 'battery' ? { device_class: 'battery' } : {}),
      },
      value: rounded(value.value, 1),
    };
  }
  if (value.kind === 'number') {
    return {
      platform: 'sensor',
      config: {
        ...(value.unit ? { unit_of_measurement: value.unit } : {}),
        ...stateClass(meaning),
        ...numberClass(meaning, value.unit),
      },
      value: rounded(value.value, value.decimals ?? DEFAULT_DECIMALS),
    };
  }
  return {
    platform: 'sensor',
    config: {},
    value: stateWord(key, value.key),
  };
}

/**
 * What one signal publishes: itself, or each cell of a split, named after
 * the cell, since a split's readings live in its cells.
 */
function publishedParts(signal: DeviceSignal) {
  if (signal.display.kind !== 'split') {
    return [
      {
        keySuffix: '',
        nameSuffix: '',
        value: signal.value,
        tone: scoreDeviceSignal(signal).tone,
      },
    ];
  }
  return signal.display.cells.map((cell, index) => ({
    keySuffix: `_${index + 1}`,
    nameSuffix: ` ${englishText(cell.label_key) ?? index + 1}`,
    value: cell.value,
    tone: scoreDeviceSignal({ key: signal.key, severity: cell.severity }).tone,
  }));
}

/** One entity for a signal, or for one cell of it. */
function signalEntity(
  signalKey: DeviceSignalKey,
  signal: DeviceSignal,
  part: { key: string; name: string; value: SignalValue; tone: string },
): HaEntity | HaUnreadEntity {
  const attributes = { tone: part.tone };
  const alwaysAvailable = signalKey === DEVICE_SIGNAL_KEYS.LAST_SEEN;
  const meaning = SIGNAL_MEANINGS[signalKey];
  const read = signalReading(signalKey, part.value, meaning);
  if (read === null) {
    return {
      key: part.key,
      name: part.name,
      unread: true,
      attributes,
      alwaysAvailable,
    };
  }
  const liveIcon = LIVE_ICON_CLASSES.has(read.config.device_class);
  return {
    key: part.key,
    name: part.name,
    platform: read.platform,
    config: {
      ...read.config,
      ...(liveIcon ? {} : { icon: SIGNAL_ICONS[signal.icon] }),
      ...(meaning.role === 'hardware' ? { entity_category: 'diagnostic' } : {}),
      ...(OFF_BY_DEFAULT.has(signalKey) ? { enabled_by_default: false } : {}),
    },
    value: read.value,
    attributes,
    alwaysAvailable,
  };
}

/**
 * One problem sensor for the whole device, carrying how urgent it is and
 * which signals say so as attributes.
 */
function attentionEntity(signals: readonly DeviceSignal[]): HaEntity {
  const level = deviceAttentionTone(signals);
  const reasons = signals
    .filter((signal) => scoreDeviceSignal(signal).tone !== 'calm')
    .map((signal) => signal.key);
  return {
    key: 'attention',
    platform: 'binary_sensor',
    name: 'Needs attention',
    config: { device_class: 'problem' },
    value: level ? ON : OFF,
    attributes: { level, reasons },
    alwaysAvailable: true,
  };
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
 * one per signal its controller reports, each saying how urgent it is
 * (`tone`). Two signals sharing a metric (a feeder with two bowls) are
 * numbered in the order they arrive.
 */
export function deviceEntities(
  reading: DeviceStatusReading,
): (HaEntity | HaUnreadEntity)[] {
  const entities: (HaEntity | HaUnreadEntity)[] = [
    attentionEntity(reading.signals),
  ];
  const seen = new Map<string, number>();

  for (const signal of reading.signals) {
    if (!isSignalKey(signal.key) || UNPUBLISHED.has(signal.key)) continue;
    const name = englishText(signal.label_key) ?? signal.key;

    const nth = (seen.get(signal.key) ?? 0) + 1;
    seen.set(signal.key, nth);
    const key = nth === 1 ? signal.key : `${signal.key}_${nth}`;
    const entityName = nth === 1 ? name : `${name} ${nth}`;

    for (const part of publishedParts(signal)) {
      entities.push(
        signalEntity(signal.key, signal, {
          key: `${key}${part.keySuffix}`,
          name: `${entityName}${part.nameSuffix}`,
          value: part.value,
          tone: part.tone,
        }),
      );
    }
  }
  return entities;
}
