export type HaPlatform =
  | 'sensor'
  | 'binary_sensor'
  | 'camera'
  | 'switch'
  | 'number'
  | 'select'
  | 'button';

/** Platforms that read no value out of the device's state message. */
export const STATELESS_PLATFORMS: ReadonlySet<HaPlatform> = new Set([
  'camera',
  'button',
]);

/**
 * One Home Assistant entity before it is placed on a device: its platform,
 * its settings, and the value it currently reads. `value` lands in the
 * device's state message under `key`; `null` reads as unknown there.
 */
export interface HaEntity {
  key: string;
  platform: HaPlatform;
  name: string;
  config: Record<string, unknown>;
  value?: unknown;
  /** Metadata published beside the value, never a datapoint of its own. */
  attributes?: Record<string, unknown>;
  /** Stays readable while the device itself is offline. */
  alwaysAvailable?: boolean;
}

export const TIMESTAMP = { device_class: 'timestamp' };

/**
 * A measurement as it is worth reading: a sum of sips or a span of days
 * carries a dozen digits of floating-point residue that would otherwise reach
 * every dashboard.
 */
export const rounded = (value: number, decimals: number): number =>
  Number(value.toFixed(decimals));

export const isoOrNull = (date: Date | null): string | null =>
  date ? date.toISOString() : null;
