/**
 * A litter visit's key, unique per device: the second the pet stepped in. The
 * device's records and its pet-out graph list the same visit under different
 * event ids.
 */
export function litterExternalId(timeIn: number): string {
  return `litter:${timeIn}`;
}

/**
 * A meal's key, unique per device: its cloud event id, or without one its
 * device and times, which the cloud never repeats for two meals.
 */
export function eatExternalId(options: {
  eventId: string | null;
  deviceId: number | null;
  eatStartTime: number;
  eatEndTime: number;
}): string {
  if (options.eventId) return `eat:${options.eventId}`;
  return `eat:${options.deviceId ?? 'unknown'}:${options.eatStartTime}:${options.eatEndTime}`;
}

/** A dispense's key, unique per device, on the same terms as a meal's. */
export function dispenseExternalId(options: {
  eventId: string | null;
  deviceId: number | null;
  dispensedAt: number;
}): string {
  if (options.eventId) return `dispense:${options.eventId}`;
  return `dispense:${options.deviceId ?? 'unknown'}:${options.dispensedAt}`;
}
