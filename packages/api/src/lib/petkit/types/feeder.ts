import { fromZonedTime } from 'date-fns-tz';
import { PetKitDeviceType } from '../const/devices.ts';
import {
  keepValidItems,
  requireShape,
  type SkipItem,
} from '../../responseShape.ts';
import type {
  PetKitFeederMediaDay,
  PetKitFeederMediaRecords,
} from '../media/types.ts';
import {
  FeederDetailResponseCheck,
  FeederRecordDayCheck,
  FeederRecordItemCheck,
  FeederRecordsResponseCheck,
  type FeederDetailWire,
  type FeederEventStateWire,
  type FeederRecordItemWire,
} from '../responseSchemas.ts';
import { readCloudPetId, readErrorCode } from '../utils/apiPayload.ts';

export interface FeederState {
  eating: number | null;
  feeding: number | null;
  cameraStatus: number | null;
  /** 0 offline, 1 on mains, 2 on battery. */
  pim: number | null;
  /** Battery steps 0 to 4, meaningful while `pim` is 2. */
  batteryPower: number | null;
  /** The hopper of a single-hopper feeder; what each value means depends on the model. */
  food: number | null;
  /** The two hoppers of a dual-hopper feeder. */
  food1: number | null;
  food2: number | null;
  desiccantLeftDays: number | null;
  /** The fault the feeder reports, or `null` when it reports none. */
  errorCode: string | null;
  wifiRssi: number | null;
}

/** A feeder's detail: the device it was asked for, and its state. */
export interface FeederDevice {
  id: number;
  state: FeederState;
}

export interface FeederEatRecord {
  eventId: string | null;
  deviceId: number | null;
  petId: string | null;
  eatStartTime: number | null;
  eatEndTime: number | null;
  /**
   * Grams eaten, measured by the device's food scale. Populated only on feeders
   * with a scale (PetKit D3, `eatWeight`); `null` on camera/scale-less feeders,
   * where `duration` is the only consumption signal. This is NOT the auger
   * `amount` — dispensed grams live on {@link FeederDispenseRecord}.
   */
  eatWeight: number | null;
  duration: number | null;
}

/**
 * What became of a feed item; see {@link classifyFeedOutcome}. `unknown` is a
 * meal that never started and that PetKit has moved to tomorrow.
 */
export type FeederDispenseOutcome =
  | 'dispensed'
  | 'pending'
  | 'skipped'
  | 'failed'
  | 'unknown';

/**
 * A metered food release (the `feed` record list). Distinct from an eat record:
 * it carries grams dispensed, never an eating window. Grams here are a device
 * action, not consumption.
 */
export interface FeederDispenseRecord {
  eventId: string | null;
  deviceId: number | null;
  /** Scheduled/planned grams for this feed, both hoppers summed. */
  plannedAmount: number | null;
  /** Grams the auger actually output, both hoppers summed, when reported. */
  dispensedAmount: number | null;
  /** Epoch seconds the feed ran; see {@link readDispensedAt}. */
  dispensedAt: number | null;
  outcome: FeederDispenseOutcome;
  /** PetKit's `src` code for what started the feed; see `dispenseCause`. */
  src: number | null;
}

/** The device family and the account's zone, which a feed item is read against. */
export interface FeederRecordContext {
  deviceType: string;
  timeZone: string;
}

export function normalizeFeederState(
  state: FeederDetailWire['state'],
): FeederState {
  return {
    eating: state?.eating ?? null,
    feeding: state?.feeding ?? null,
    cameraStatus: state?.cameraStatus ?? null,
    pim: state?.pim ?? null,
    batteryPower: state?.batteryPower ?? null,
    food: state?.food ?? null,
    food1: state?.food1 ?? null,
    food2: state?.food2 ?? null,
    desiccantLeftDays: state?.desiccantLeftDays ?? null,
    errorCode: readErrorCode(state?.errorCode),
    wifiRssi: state?.wifi?.rsq ?? null,
  };
}

function normalizeFeederEatRecord(item: FeederRecordItemWire): FeederEatRecord {
  return {
    eventId: item.eventId ?? null,
    deviceId: item.deviceId ?? null,
    petId: readCloudPetId(item.petId),
    eatStartTime: item.eatStartTime ?? null,
    eatEndTime: item.eatEndTime ?? null,
    eatWeight: item.eatWeight ?? null,
    duration: item.duration ?? null,
  };
}

function readEventStateCompletedAt(
  state: FeederEventStateWire | null | undefined,
): number | null {
  const raw = state?.completedAt;
  if (raw == null) return null;
  const n = typeof raw === 'string' ? Number(raw) : raw;
  return Number.isFinite(n) ? n : null;
}

/** Sum of the fields that are present, or null when none is. */
function sumPresent(
  values: ReadonlyArray<number | null | undefined>,
): number | null {
  const present = values.filter((v): v is number => v != null);
  if (present.length === 0) return null;
  return present.reduce((total, v) => total + v, 0);
}

/** D1 and Mini report no `state.result`; every other feeder does. */
const RESULTLESS_FEEDER_TYPES: ReadonlySet<string> = new Set([
  PetKitDeviceType.FEEDER,
  PetKitDeviceType.FEEDER_MINI,
]);

/** The `state.result` a surplus-control skip reports, which differs by family. */
const SURPLUS_RESULT_BY_TYPE: ReadonlyMap<string, number> = new Map([
  [PetKitDeviceType.D3, 6],
  [PetKitDeviceType.D4SH, 8],
  [PetKitDeviceType.D4H, 8],
]);

const CANCELLED_RESULT = 7;

/** `state.result` values the PetKit app shows as dispensed. */
const DISPENSED_RESULTS: ReadonlySet<number> = new Set([
  0, 1, 2, 4, 5, 6, 9, 10, 11, 12, 13,
]);

const MANUAL_ON_DEVICE_SRC = 4;

function readDispensedAmount(item: FeederRecordItemWire): number | null {
  return sumPresent([
    item.state?.realAmount,
    item.state?.realAmount1,
    item.state?.realAmount2,
  ]);
}

function classifyResultlessOutcome(
  item: FeederRecordItemWire,
  state: FeederEventStateWire,
): FeederDispenseOutcome {
  const errCode = state.errCode;
  if (errCode != null && !['', '0'].includes(String(errCode).trim())) {
    return 'failed';
  }
  if (readEventStateCompletedAt(state) != null) return 'dispensed';
  if (item.src === MANUAL_ON_DEVICE_SRC) return 'dispensed';
  return 'pending';
}

function classifyResultOutcome(
  item: FeederRecordItemWire,
  state: FeederEventStateWire,
  deviceType: string,
): FeederDispenseOutcome {
  const result = state.result ?? null;
  if (result == null) return 'failed';
  if (SURPLUS_RESULT_BY_TYPE.get(deviceType) === result) return 'skipped';
  if (result === CANCELLED_RESULT) return 'skipped';
  const dispensed = readDispensedAmount(item) ?? 0;
  if (DISPENSED_RESULTS.has(result) && dispensed > 0) return 'dispensed';
  return 'failed';
}

/**
 * A feed item's outcome as homeassistant_petkit's `schedule.py` reads it. D1
 * and Mini count an empty `errCode` plus a `completedAt` as dispensed, and a
 * button feed (`src` 4) reports no `completedAt` at all; every other family
 * classifies by `state.result`, with surplus and cancel codes meaning skipped.
 */
function classifyFeedOutcome(
  item: FeederRecordItemWire,
  deviceType: string,
): FeederDispenseOutcome {
  if (item.status === 3) return 'pending';
  if (item.status === 1) return 'skipped';
  if (item.status === 2) return 'unknown';
  const state = item.state;
  if (state == null) return 'pending';
  const family = deviceType.toLowerCase();
  if (RESULTLESS_FEEDER_TYPES.has(family)) {
    return classifyResultlessOutcome(item, state);
  }
  return classifyResultOutcome(item, state, family);
}

/** Epoch seconds of `time` (seconds past midnight) on `day` (`yyyyMMdd`) in `timeZone`. */
function readScheduledAt(
  day: number | null | undefined,
  time: number | null | undefined,
  timeZone: string,
): number | null {
  if (day == null || time == null) return null;
  const match = /^(\d{4})(\d{2})(\d{2})$/.exec(String(day));
  if (!match) return null;
  const [, year, month, date] = match;
  const midnight = fromZonedTime(`${year}-${month}-${date}T00:00:00`, timeZone);
  const seconds = midnight.getTime() / 1000 + time;
  return Number.isFinite(seconds) ? seconds : null;
}

/**
 * When the feed ran: `completedAt` when the device reports it, otherwise the
 * record's own `timestamp`, otherwise the time of day it was set for. The
 * fallbacks exist for D1/Mini button feeds, which never report `completedAt`.
 */
function readDispensedAt(
  item: FeederRecordItemWire,
  day: number | null | undefined,
  timeZone: string,
): number | null {
  return (
    item.completedAt ??
    readEventStateCompletedAt(item.state) ??
    item.timestamp ??
    readScheduledAt(day, item.time, timeZone)
  );
}

function normalizeFeederDispenseRecord(
  item: FeederRecordItemWire,
  day: number | null | undefined,
  context: FeederRecordContext,
): FeederDispenseRecord {
  return {
    eventId: item.eventId ?? null,
    deviceId: item.deviceId ?? null,
    plannedAmount: item.amount ?? sumPresent([item.amount1, item.amount2]),
    dispensedAmount: readDispensedAmount(item),
    dispensedAt: readDispensedAt(item, day, context.timeZone),
    outcome: classifyFeedOutcome(item, context.deviceType),
    src: item.src ?? null,
  };
}

/** A record day whose items passed their checks. */
interface FeederRecordDay {
  day: number | null;
  items: FeederRecordItemWire[];
}

/** The checked days of one kind's list; a day or item that fails is handed to `skip`. */
function readRecordDays(
  days: readonly unknown[] | null | undefined,
  path: string,
  skip: SkipItem,
): FeederRecordDay[] {
  return keepValidItems(FeederRecordDayCheck, days ?? [], path, skip).map(
    (day, index) => ({
      day: day.day ?? null,
      items: keepValidItems(
        FeederRecordItemCheck,
        day.items ?? [],
        `${path}/${index}/items`,
        skip,
      ),
    }),
  );
}

export interface FeederRecords {
  /** Eating windows the camera or scale saw. */
  eatRecords: FeederEatRecord[];
  /** Food the feeder released, from the `feed` list. */
  dispenseRecords: FeederDispenseRecord[];
  mediaRecords: PetKitFeederMediaRecords;
}

/**
 * A feeder's record reply: one list of eat days, or a list per kind, either
 * possibly wrapped in `{ list }`. A reply of neither shape is a
 * `ResponseShapeError`; a day or record that fails its check is handed to
 * `skip` and the rest are read.
 */
export function readFeederRecords(
  value: unknown,
  request: string,
  skip: SkipItem,
  context: FeederRecordContext,
): FeederRecords {
  const reply = requireShape(FeederRecordsResponseCheck, value, request);
  if (Array.isArray(reply) || reply.list != null) {
    const eatOnly = Array.isArray(reply) ? reply : reply.list;
    const eat = readRecordDays(
      eatOnly,
      Array.isArray(reply) ? '' : '/list',
      skip,
    );
    return {
      eatRecords: eat.flatMap((day) => day.items.map(normalizeFeederEatRecord)),
      dispenseRecords: [],
      mediaRecords: { eat: eat.map(toMediaDay) },
    };
  }

  const eat = readRecordDays(reply.eat, '/eat', skip);
  const feed = readRecordDays(reply.feed, '/feed', skip);
  return {
    eatRecords: eat.flatMap((day) => day.items.map(normalizeFeederEatRecord)),
    dispenseRecords: feed.flatMap((day) =>
      day.items.map((item) =>
        normalizeFeederDispenseRecord(item, day.day, context),
      ),
    ),
    mediaRecords: {
      eat: eat.map(toMediaDay),
      feed: feed.map(toMediaDay),
      move: readRecordDays(reply.move, '/move', skip).map(toMediaDay),
      pet: readRecordDays(reply.pet, '/pet', skip).map(toMediaDay),
    },
  };
}

function toMediaDay(day: FeederRecordDay): PetKitFeederMediaDay {
  return { items: day.items };
}

/**
 * The detail reply for the device `id`, or a `ResponseShapeError` naming
 * `request`.
 */
export function readFeederDetail(
  value: unknown,
  request: string,
  id: number,
): FeederDevice {
  const reply = requireShape(FeederDetailResponseCheck, value, request);
  return { id, state: normalizeFeederState(reply.state) };
}
