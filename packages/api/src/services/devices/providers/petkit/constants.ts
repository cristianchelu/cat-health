/**
 * Where every PetKit account's region lookup starts: `PETKIT_API_BASE_URL`
 * when set, which points a dev install at the fake cloud, else `undefined` for
 * PetKit's own passport host.
 */
export function petKitPassportOverride(
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  return env.PETKIT_API_BASE_URL || undefined;
}

export const PETKIT_MQTT_REFRESH_DEBOUNCE_MS = 500;
export const PETKIT_STATE_POLL_INTERVAL_MS = 190_000;
export const PETKIT_STATE_POLL_INTERVAL_NO_MQTT_MS = 60_000;
