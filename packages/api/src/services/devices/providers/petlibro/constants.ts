import type { DeviceType, PetLibroRegion } from 'shared';

/** API host per account region. The community clients know only the US one. */
export const PETLIBRO_API_HOSTS: Readonly<Record<PetLibroRegion, string>> = {
  US: 'https://api.us.petlibro.com',
};

/**
 * Where an account's requests go: `PETLIBRO_API_BASE_URL` when set, which
 * points a dev install at the replay cloud, else the region's host.
 */
export function petLibroApiHost(
  region: PetLibroRegion,
  env: NodeJS.ProcessEnv = process.env,
): string {
  return env.PETLIBRO_API_BASE_URL || PETLIBRO_API_HOSTS[region];
}

/** The Android app's identity, which the login endpoint requires. */
export const PETLIBRO_APP_ID = 1;
export const PETLIBRO_APP_SN = 'c35772530d1041699c87fe62348507a8';
export const PETLIBRO_APP_VERSION = '1.3.45';

export const PETLIBRO_DEFAULT_TIME_ZONE = 'UTC';

/** Envelope `code` values the client acts on. */
export const PetLibroCode = {
  OK: 0,
  NOT_YET_LOGIN: 1009,
  ILLEGAL_PASSWORD: 1102,
  /** The device would not take a setting (PETLIBRO API specification). */
  DEVICE_PROPERTY_SET_ERROR: 1402,
  /** The device was busy, refused or did not answer a command (PETLIBRO API specification). */
  DEVICE_SERVICE_CALL_ERROR: 1403,
} as const;

/** How long the cloud waits on the device for a desiccant reset, as the app asks (PETLIBRO API specification). */
export const PETLIBRO_DESICCANT_RESET_TIMEOUT_MS = 5_000;

/** Feeders whose bowl the cloud weighs, so their data-side `realInfo` says how the bowls are laid out. */
export const PETLIBRO_WEIGHING_FEEDERS: ReadonlySet<string> = new Set([
  'Granary 2 Vision',
]);

export const PETLIBRO_REQUEST_TIMEOUT_MS = 15_000;
export const PETLIBRO_RETRY_MAX_ATTEMPTS = 3;
export const PETLIBRO_RETRY_BASE_DELAY_MS = 2_000;
export const PETLIBRO_RETRY_MAX_DELAY_MS = 60_000;
export const PETLIBRO_RETRYABLE_STATUSES: ReadonlySet<number> = new Set([
  429, 500, 502, 503, 504,
]);

export const PETLIBRO_POLL_INTERVAL_MS = 5 * 60_000;
export const PETLIBRO_UNAVAILABLE_AFTER_FAILURES = 3;

export const PETLIBRO_WORK_RECORD_PAGE_SIZE = 25;
export const PETLIBRO_WORK_RECORD_BACKFILL_MS = 30 * 24 * 60 * 60_000;
/** How far behind its cursor each poll looks again, for records filed late. */
export const PETLIBRO_WORK_RECORD_OVERLAP_MS = 10 * 60_000;

/** The work record a completed dispense files. */
export const PETLIBRO_DISPENSE_RECORD_TYPE = 'GRAIN_OUTPUT_SUCCESS';

/** The `eventType` of a dispense the feeder's own meal plan triggered. */
export const PETLIBRO_SCHEDULED_FEED_EVENT_TYPE = 'FEEDING_PLAN_SUCCESS';

/**
 * Grams the PetLibro app shows for one portion (1/12 cup). It is the app's
 * display factor, not a weighing, so a device's `grams_per_portion` wins.
 */
export const PETLIBRO_NOMINAL_GRAMS_PER_PORTION = 10;

/**
 * Feeders that keep no work records: the community integration never asks
 * the wet food feeder for them, so its dispenses are not polled.
 */
export const PETLIBRO_PRODUCTS_WITHOUT_WORK_RECORDS: ReadonlySet<string> =
  new Set(['Polar Wet Food Feeder']);

/** Our device type for each `productName`; anything else is not offered. */
export const PETLIBRO_PRODUCT_TYPES: Readonly<Record<string, DeviceType>> = {
  'Granary Smart Feeder': 'feeder',
  'Granary Smart Camera Feeder': 'feeder',
  'Granary 2 Vision': 'feeder',
  'Granary 2 Vision Duo': 'feeder',
  'Air Smart Feeder': 'feeder',
  'Space Smart Feeder': 'feeder',
  'One RFID Smart Feeder': 'feeder',
  'Polar Wet Food Feeder': 'feeder',
  'Dockstream Smart Fountain': 'water_fountain',
  'Dockstream Smart RFID Fountain': 'water_fountain',
  'Dockstream 2 Smart Fountain': 'water_fountain',
  'Dockstream 2 Smart Cordless Fountain': 'water_fountain',
  'Luma Smart Litter Box': 'litterbox',
};
