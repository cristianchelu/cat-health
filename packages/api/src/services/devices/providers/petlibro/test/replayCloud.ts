import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { getISODay, format } from 'date-fns';
import { isRecord } from 'shared';

import { PetLibroCode } from '../constants.ts';
import { petLibroCloud, type PetLibroHandler } from './petLibroFixtures.ts';

/**
 * A PetLibro cloud that answers from the redacted community captures in
 * `../captures/`, for tests and for the dev server in
 * `src/scripts/fake-clouds/petlibro.ts`. Where a model has no capture of an
 * endpoint it borrows the nearest one; `../captures/README.md` lists which.
 */

type Json = Record<string, unknown>;

const CAPTURES = new URL('../captures/', import.meta.url);

function capture(name: string): Json {
  const json: unknown = JSON.parse(
    readFileSync(new URL(name, CAPTURES), 'utf8'),
  );
  if (!isRecord(json)) throw new Error(`capture ${name} is not an object`);
  return json;
}

function objects(value: unknown): Json[] {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

function dataObject(envelope: Json): Json {
  return isRecord(envelope.data) ? envelope.data : {};
}

function reply(envelope: Json): Response {
  return new Response(JSON.stringify(envelope), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

function ok(data: unknown): Response {
  return reply({ code: PetLibroCode.OK, msg: null, data });
}

function refused(code: number, msg: string): Response {
  return reply({ code, msg, data: null });
}

/** What the cloud answers a request missing a field (upstream PR #328). */
const INVALID_REQUEST = 1002;

/** The work record type of the captured PLAF301 dispense. */
const DISPENSE_RECORD_TYPE = 'GRAIN_OUTPUT_SUCCESS';

/** The household's feeders, both of which file work records for a dispense. */
const FEEDERS_FILING_WORK_RECORDS: ReadonlySet<string> = new Set([
  'One RFID Smart Feeder',
  'Granary 2 Vision',
]);

export const REPLAY_FEEDER_SN = 'AF0601FAKE000001';
export const REPLAY_VISION_FEEDER_SN = 'AF0001FAKE000002';
export const REPLAY_FOUNTAIN_SN = 'WF0101FAKE000003';
export const REPLAY_LITTER_BOX_SN = 'LB01FAKE00000004';

interface ReplayDevice {
  /** The device's `/device/device/list` entry. */
  listing: Json;
  /** `/device/device/realInfo` data, with the serial put back as this device's. */
  realInfo: Json;
  /** `/data/data/realInfo` data; `null` where no capture exists. */
  dataRealInfo: Json | null;
  /** Flattened work records, each with a numeric `recordTime`. */
  workRecords: Json[];
  online: boolean;
}

/** A capture's payload under another device's serial, for a model that borrows it. */
function asDevice(data: Json, sn: string): Json {
  return { ...data, deviceSn: sn };
}

/** Captured records moved forward so the newest lands at `now`. */
function replayedRecords(now: number): Json[] {
  const days = objects(capture('work-record-list.plaf301.json').data);
  const records = days.flatMap((day) => objects(day.workRecords));
  const times = records.flatMap((record) =>
    typeof record.recordTime === 'number' ? [record.recordTime] : [],
  );
  const shift = times.length > 0 ? now - Math.max(...times) : 0;
  return records.map((record) => moved(record, shift));
}

function moved(record: Json, shift: number): Json {
  const shifted = { ...record };
  for (const key of ['recordTime', 'createTime']) {
    const value = record[key];
    if (typeof value === 'number') shifted[key] = value + shift;
  }
  if (typeof shifted.recordTime === 'number') {
    shifted.formatRecordTime = format(shifted.recordTime, 'yyyy-MM-dd HH:mm');
  }
  return shifted;
}

function household(now: number): Map<string, ReplayDevice> {
  const fountainListing = objects(capture('device-list.plwf105.json').data)[0];
  const cameraFeederInfo = dataObject(capture('device-realinfo.plaf203.json'));

  const devices: Array<[string, ReplayDevice]> = [
    [
      REPLAY_FEEDER_SN,
      {
        listing: capture('device-list-item.plaf301.json'),
        realInfo: asDevice(cameraFeederInfo, REPLAY_FEEDER_SN),
        dataRealInfo: null,
        workRecords: replayedRecords(now),
        online: true,
      },
    ],
    [
      REPLAY_VISION_FEEDER_SN,
      {
        // Assembled: no account has posted a Granary 2 Vision listing.
        listing: {
          deviceSn: REPLAY_VISION_FEEDER_SN,
          name: 'Study feeder',
          productIdentifier: 'PLAF205',
          productName: 'Granary 2 Vision',
          online: true,
        },
        realInfo: asDevice(cameraFeederInfo, REPLAY_VISION_FEEDER_SN),
        dataRealInfo: dataObject(capture('data-realinfo.plaf205.json')),
        workRecords: [],
        online: true,
      },
    ],
    [
      REPLAY_FOUNTAIN_SN,
      {
        listing: fountainListing ?? {},
        realInfo: dataObject(capture('device-realinfo.plwf105.json')),
        dataRealInfo: null,
        workRecords: [],
        online: true,
      },
    ],
    [
      REPLAY_LITTER_BOX_SN,
      {
        // Assembled: no account has posted a Luma listing.
        listing: {
          deviceSn: REPLAY_LITTER_BOX_SN,
          name: 'Bathroom litter box',
          productIdentifier: 'PLLB001',
          productName: 'Luma Smart Litter Box',
          online: true,
        },
        // The excerpt leaves out what the integration also reads; the
        // assembled fields fill those in under it.
        realInfo: {
          ...dataObject(capture('device-realinfo.pllb001.assembled.json')),
          ...dataObject(capture('device-realinfo.pllb001.json')),
        },
        dataRealInfo: dataObject(
          capture('data-realinfo.pllb001.assembled.json'),
        ),
        workRecords: [],
        online: true,
      },
    ],
  ];
  return new Map(devices);
}

/** Whether a device files a work record for each dispense. */
function dispenses(device: ReplayDevice): boolean {
  const product = device.listing.productName;
  return (
    typeof product === 'string' && FEEDERS_FILING_WORK_RECORDS.has(product)
  );
}

/**
 * Records in the window a request names, newest first and at most `size`
 * of them, in day buckets, counting `size` in records as the client expects.
 */
function workRecordDays(device: ReplayDevice, body: Json): Json[] | null {
  const { startTime, endTime, size } = body;
  if (typeof startTime !== 'number' || typeof endTime !== 'number') {
    return null;
  }
  const types = Array.isArray(body.type) ? body.type : [];
  const limit = typeof size === 'number' ? size : 25;
  const page = device.workRecords
    .filter((record) => {
      const at = record.recordTime;
      return typeof at === 'number' && at >= startTime && at <= endTime;
    })
    .filter((record) => types.length === 0 || types.includes(record.type))
    .toSorted((a, b) => Number(b.recordTime) - Number(a.recordTime))
    .slice(0, limit);

  const days = new Map<string, Json[]>();
  for (const record of page) {
    const day = format(Number(record.recordTime), 'yyyy/MM/dd');
    days.set(day, [...(days.get(day) ?? []), record]);
  }
  return [...days].map(([day, workRecords]) => ({
    recordTime: day,
    dayOfWeek: getISODay(Number(workRecords[0]?.recordTime)),
    workRecords,
  }));
}

export interface PetLibroReplayCloud {
  /** Per path, for `petLibroCloud` or the dev server. */
  readonly handlers: Record<string, PetLibroHandler>;
  /** A `fetch` serving `handlers`, for `mock.method(globalThis, 'fetch', …)`. */
  readonly fetchImpl: typeof fetch;
  /** Serials of the devices the account lists. */
  readonly serials: readonly string[];
  /** Files a completed dispense on one feeder, or on every one that files them. */
  dispense(options?: { sn?: string; portions?: number }): void;
  setOnline(sn: string, online: boolean): void;
  /** Overrides fields of one device's `realInfo`, as a changed sensor would. */
  setRealInfo(sn: string, fields: Json): void;
  /** The same, for its `/data/data/realInfo`. */
  setDataRealInfo(sn: string, fields: Json): void;
  /** Serves the work record days wrapped in an object, the way the pet list wraps its pets. */
  setReshaped(reshaped: boolean): void;
  /** Revokes every token and answers each login with the captured refusal. */
  setRefusingLogin(refusing: boolean): void;
  /** What the scenarios have changed, for the dev server's state route. */
  state(): Json;
}

export function createPetLibroReplayCloud(
  options: { now?: () => number } = {},
): PetLibroReplayCloud {
  const now = options.now ?? Date.now;
  const devices = household(now());
  const tokens = new Set<string>();
  let reshaped = false;
  let refusingLogin = false;

  /** The captured dispense, which every scripted one is a moved copy of. */
  const template =
    [...devices.values()]
      .flatMap((device) => device.workRecords)
      .find((record) => record.type === DISPENSE_RECORD_TYPE) ?? {};

  /** Answers with `answer` for a token a login minted, else as an expired session. */
  const authed =
    (answer: (body: Json) => Response): PetLibroHandler =>
    (body, headers) => {
      const token = headers.get('token');
      if (!token || !tokens.has(token)) {
        return refused(PetLibroCode.NOT_YET_LOGIN, 'NOT_YET_LOGIN');
      }
      return answer(body);
    };

  /** Answers for the device a request names. */
  const forDevice = (answer: (device: ReplayDevice, body: Json) => Response) =>
    authed((body) => {
      const device = devices.get(String(body.deviceSn ?? body.id));
      if (!device) return refused(INVALID_REQUEST, 'Invalid request');
      return answer(device, body);
    });

  const handlers: Record<string, PetLibroHandler> = {
    '/member/auth/login': () => {
      if (refusingLogin) return reply(capture('login.illegal-password.json'));
      const token = `replay-${randomUUID()}`;
      tokens.add(token);
      const login = capture('login.json');
      return reply({ ...login, data: { ...dataObject(login), token } });
    },
    '/device/device/list': authed(() =>
      ok(
        [...devices.values()].map((device) => ({
          ...device.listing,
          online: device.online,
        })),
      ),
    ),
    '/device/device/realInfo': forDevice((device) =>
      ok({ ...device.realInfo, online: device.online }),
    ),
    '/data/data/realInfo': forDevice((device) => ok(device.dataRealInfo)),
    '/member/pet/list': authed(() => reply(capture('pet-list.json'))),
    '/device/workRecord/list': forDevice((device, body) => {
      const days = workRecordDays(device, body);
      if (!days) return refused(INVALID_REQUEST, 'Invalid request');
      if (reshaped) return ok({ list: days });
      return ok(days);
    }),
  };

  const feeders = (sn?: string) =>
    [...devices].filter(
      ([deviceSn, device]) =>
        dispenses(device) && (sn === undefined || sn === deviceSn),
    );

  return {
    handlers,
    fetchImpl: petLibroCloud(handlers).fetchImpl,
    serials: [...devices.keys()],
    dispense({ sn, portions = 1 } = {}) {
      const shift = now() - Number(template.recordTime);
      for (const [deviceSn, device] of feeders(sn)) {
        const record = {
          ...template,
          id: randomUUID().replaceAll('-', ''),
          deviceSn,
          expectGrainNum: portions,
          actualGrainNum: portions,
        };
        device.workRecords.push(moved(record, shift));
      }
    },
    setOnline(sn, online) {
      const device = devices.get(sn);
      if (!device) throw new Error(`no replayed device ${sn}`);
      device.online = online;
    },
    setRealInfo(sn, fields) {
      const device = devices.get(sn);
      if (!device) throw new Error(`no replayed device ${sn}`);
      device.realInfo = { ...device.realInfo, ...fields };
    },
    setDataRealInfo(sn, fields) {
      const device = devices.get(sn);
      if (!device) throw new Error(`no replayed device ${sn}`);
      device.dataRealInfo = { ...device.dataRealInfo, ...fields };
    },
    setReshaped(value) {
      reshaped = value;
    },
    setRefusingLogin(value) {
      refusingLogin = value;
      if (value) tokens.clear();
    },
    state() {
      return {
        reshaped,
        refusingLogin,
        devices: [...devices].map(([sn, device]) => ({
          sn,
          productName: device.listing.productName,
          online: device.online,
          workRecords: device.workRecords.length,
        })),
      };
    },
  };
}
