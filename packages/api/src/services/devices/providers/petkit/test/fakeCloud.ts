import { randomUUID } from 'node:crypto';
import { format } from 'date-fns';
import { isRecord } from 'shared';

import {
  createFakeCloud,
  jsonResponse,
  objects,
  readCapture,
  type FakeRequest,
  type FakeRoute,
  type Json,
} from '../../../../../../test/helpers/fakeCloud/fakeCloud.ts';
import {
  ControlTimers,
  fieldParams,
  numberParam,
  onParam,
  type FakeCloudControls,
} from '../../../../../../test/helpers/fakeCloud/fakeCloudServer.ts';
import {
  LiveStates,
  shifted,
  shiftToNow,
} from '../../../../../../test/helpers/fakeCloud/replayState.ts';

/**
 * A PetKit cloud built from py-petkit-api's response models and the PetKit
 * fixtures, for tests and the dev server in `src/scripts/fake-clouds/petkit.ts`.
 * `../captures/README.md` says where each reply comes from. Region lookup and
 * login are faked; MQTT and Agora are not, so those requests go unanswered.
 */

const CAPTURES = new URL('../captures/', import.meta.url);

function reply(name: string): unknown {
  return readCapture(CAPTURES, name).result;
}

function ok(result: unknown): Response {
  return jsonResponse({ result });
}

/** PetKit's error envelope; the client reads 5 as an expired session and 122 as refused credentials. */
function refused(code: number, msg: string): Response {
  return jsonResponse({ error: { code, msg } });
}

const SESSION_EXPIRED = 5;
const LOGIN_REFUSED = 122;
const DEVICE_NOT_FOUND = 703;

/** A session lasts a week, so the client never logs in again on its own clock. */
const SESSION_SECONDS = 7 * 24 * 3600;

export const FAKE_PETKIT_PETS = [70201, 70202] as const;
export const FAKE_PETKIT_DEVICE_IDS = {
  t5: 70301,
  t6: 70302,
  d4h: 70303,
  d4sh: 70304,
  d4s: 70305,
  w5: 70306,
} as const;

const FEEDERS_WITH_RECORDS = new Set(['d4h', 'd4sh']);
const LITTERS_WITH_RECORDS = new Set(['t5', 't6']);
const FEEDER_TIMES = [
  'eatStartTime',
  'eatEndTime',
  'completedAt',
  'timestamp',
  'time',
];
const LITTER_TIMES = ['timestamp', 'time'];
const CONTENT_TIMES = ['timeIn', 'timeOut'];

interface FakeDevice {
  type: string;
  /** Today's feeder events by list (`eat`, `feed`), or a litter's visits. */
  eat: Json[];
  feed: Json[];
  visits: Json[];
  graph: Json[];
}

function itemsOf(days: unknown): Json[] {
  return objects(days).flatMap((day) => objects(day.items));
}

/** The time a record is filed under, in seconds. */
function recordTime(record: Json): number {
  for (const key of FEEDER_TIMES) {
    const value = record[key];
    if (typeof value === 'number') return value;
  }
  return 0;
}

/** The last moment a record mentions, so moving it to now leaves nothing in the future. */
function latestTime(record: Json): number {
  const content = isRecord(record.content) ? record.content : {};
  const times = [
    ...FEEDER_TIMES.map((key) => record[key]),
    ...CONTENT_TIMES.map((key) => content[key]),
  ].filter((value) => typeof value === 'number');
  return times.length > 0 ? Math.max(...times.map(Number)) : 0;
}

function moved(record: Json, keys: readonly string[], shift: number): Json {
  const out = shifted(record, keys, shift);
  if (isRecord(out.content)) {
    out.content = shifted(out.content, CONTENT_TIMES, shift);
  }
  return out;
}

/** A record as one device files it: its id, the account's first pet, a unique event id. */
function asDevicesRecord(record: Json, deviceId: number, petKey: string): Json {
  return {
    ...record,
    ...('deviceId' in record ? { deviceId } : {}),
    ...(petKey in record ? { [petKey]: String(FAKE_PETKIT_PETS[0]) } : {}),
    ...('petName' in record ? { petName: 'Pixel' } : {}),
    eventId: `${deviceId}-${String(record.eventId ?? randomUUID())}`,
  };
}

function household(nowSeconds: number): Map<number, FakeDevice> {
  const feederReplies = reply('feeder-records.json');
  const feederRecords = isRecord(feederReplies) ? feederReplies : {};
  const eat = itemsOf(feederRecords.eat);
  const feed = itemsOf(feederRecords.feed);
  const feederShift = shiftToNow([...eat, ...feed].map(latestTime), nowSeconds);

  const visits = objects(reply('litter-visit-records.json'));
  const graphReply = reply('pet-out-graph.json');
  const graph = objects(isRecord(graphReply) ? graphReply.list : []);
  const litterShift = shiftToNow(
    [...visits, ...graph].map(latestTime),
    nowSeconds,
  );

  return new Map(
    Object.entries(FAKE_PETKIT_DEVICE_IDS).map(([type, id]) => {
      const device: FakeDevice = {
        type,
        eat: [],
        feed: [],
        visits: [],
        graph: [],
      };
      if (FEEDERS_WITH_RECORDS.has(type)) {
        device.eat = eat.map((r) =>
          asDevicesRecord(moved(r, FEEDER_TIMES, feederShift), id, 'petId'),
        );
        device.feed = feed.map((r) =>
          asDevicesRecord(moved(r, FEEDER_TIMES, feederShift), id, 'petId'),
        );
      }
      if (LITTERS_WITH_RECORDS.has(type)) {
        device.visits = visits.map((r) =>
          asDevicesRecord(moved(r, LITTER_TIMES, litterShift), id, 'petId'),
        );
        device.graph = graph.map((r) =>
          asDevicesRecord(moved(r, LITTER_TIMES, litterShift), id, 'petId'),
        );
      }
      return [id, device];
    }),
  );
}

/** A feeder's records for one day, bucketed the way the cloud lists them. */
function feederDay(deviceId: number, records: Json[], day: string): Json[] {
  const items = records.filter(
    (record) => format(recordTime(record) * 1000, 'yyyyMMdd') === day,
  );
  if (items.length === 0) return [];
  return [{ day: Number(day), deviceId, items }];
}

/** PetKit's session timestamp, as `2026-07-20T10:00:00.000+0000`. */
function sessionTimestamp(at: Date): string {
  return `${at.toISOString().slice(0, 23)}+0000`;
}

export interface PetKitFakeCloud {
  handle(request: FakeRequest): Response | undefined;
  fetchImpl: typeof fetch;
  seen: FakeRequest[];
  deviceIds: readonly number[];
  /** A dispense finished now on one feeder, or on every feeder that keeps records. */
  feed(options?: { id?: number; amount?: number }): void;
  /** A pet ate at one feeder, or at every one, for `seconds` ending now. */
  eat(options?: { id?: number; pet?: number; seconds?: number }): void;
  /** A pet left one litter box, or every one, now. */
  visit(options?: { id?: number; pet?: number; weight?: number }): void;
  /** Lays fields over a device's detail `state`, as a changed sensor would. */
  setState(id: number, fields: Json): void;
  /** Ends every session, as a login on the phone does. */
  expireSessions(): void;
  setRefusingLogin(refusing: boolean): void;
  /** Answers feeder and litter records with an object where a list was. */
  setReshaped(reshaped: boolean): void;
  state(): Json;
}

export function createPetKitFakeCloud(
  options: { now?: () => number } = {},
): PetKitFakeCloud {
  const now = options.now ?? Date.now;
  const seconds = () => Math.floor(now() / 1000);
  const devices = household(seconds());
  const details = new LiveStates(
    [...devices].map(([id, device]) => {
      const file =
        device.type === 'w5'
          ? 'w5-device-data.json'
          : `${device.type}-detail.json`;
      const detail = reply(file);
      return [String(id), isRecord(detail) ? detail : {}];
    }),
  );
  const sessions = new Set<string>();
  let refusingLogin = false;
  let reshaped = false;

  const authed =
    (answer: (request: FakeRequest) => Response) => (request: FakeRequest) => {
      const session =
        request.headers.get('f-session') ?? request.headers.get('x-session');
      if (!session || !sessions.has(session)) {
        return refused(SESSION_EXPIRED, 'session expired');
      }
      return answer(request);
    };

  /** Answers for the device a request names by `id` or `deviceId`. */
  const forDevice = (
    answer: (id: number, device: FakeDevice, request: FakeRequest) => Response,
  ) =>
    authed((request) => {
      const id = Number(
        request.query.get('id') ?? request.query.get('deviceId'),
      );
      const device = devices.get(id);
      if (!device) return refused(DEVICE_NOT_FOUND, 'device not found');
      return answer(id, device, request);
    });

  const detail = forDevice((id) => ok(details.get(String(id))));

  const routes: FakeRoute[] = [
    {
      method: 'GET',
      path: '/v1/regionservers',
      answer: (request) => {
        const servers = reply('region-servers.json');
        const list = objects(isRecord(servers) ? servers.list : []);
        return ok({
          list: list.map((region) => ({
            ...region,
            gateway: `${request.origin}/latest/`,
          })),
        });
      },
    },
    {
      method: 'POST',
      path: '/latest/user/login',
      answer: () => {
        if (refusingLogin) return refused(LOGIN_REFUSED, 'wrong password');
        const login = reply('login.json');
        const session =
          isRecord(login) && isRecord(login.session) ? login.session : {};
        const id = `fake-${randomUUID()}`;
        sessions.add(id);
        return ok({
          session: {
            ...session,
            id,
            expiresIn: SESSION_SECONDS,
            createdAt: sessionTimestamp(new Date(now())),
          },
        });
      },
    },
    {
      method: 'GET',
      path: '/latest/group/family/list',
      answer: authed(() => ok(reply('family-list.json'))),
    },
    {
      method: 'POST',
      path: '/latest/discovery/device_roster_v2',
      answer: authed(() => ok(reply('device-roster.json'))),
    },
    {
      method: 'GET',
      path: '/latest/device/getPetkitDevices',
      answer: authed(() => ok(reply('device-catalog.json'))),
    },
    { method: 'POST', path: /^\/latest\/\w+\/device_detail$/, answer: detail },
    { method: 'POST', path: '/latest/w5/deviceData', answer: detail },
    {
      method: 'POST',
      path: /^\/latest\/d4s?h\/getDeviceRecord$/,
      answer: forDevice((id, device, request) => {
        if (reshaped) return ok({ eat: {}, feed: {} });
        const day = request.query.get('days') ?? format(now(), 'yyyyMMdd');
        return ok({
          eat: feederDay(id, device.eat, day),
          feed: feederDay(id, device.feed, day),
          move: [],
          pet: [],
        });
      }),
    },
    {
      method: 'POST',
      path: /^\/latest\/t[56]\/getDeviceRecordRelease$/,
      answer: forDevice((_id, device) => {
        if (reshaped) return ok({ list: {} });
        return ok(
          device.visits.toSorted((a, b) => recordTime(b) - recordTime(a)),
        );
      }),
    },
    {
      method: 'POST',
      path: /^\/latest\/t[56]\/getPetOutGraph$/,
      answer: forDevice((_id, device) => ok({ list: device.graph })),
    },
  ];
  const cloud = createFakeCloud('PetKit', routes);

  const pick = (types: ReadonlySet<string>, id?: number) =>
    [...devices].filter(
      ([deviceId, device]) =>
        types.has(device.type) && (id === undefined || id === deviceId),
    );

  return {
    handle: cloud.handle,
    fetchImpl: cloud.fetchImpl,
    seen: cloud.seen,
    deviceIds: [...devices.keys()],
    feed({ id, amount = 10 } = {}) {
      const at = seconds();
      for (const [deviceId, device] of pick(FEEDERS_WITH_RECORDS, id)) {
        device.feed.push({
          eventId: `${deviceId}-feed-${at}`,
          deviceId,
          amount,
          completedAt: at,
          timestamp: at,
          src: 1,
          isExecuted: 1,
          state: { realAmount: amount, result: 0, completedAt: at },
        });
      }
    },
    eat({ id, pet = FAKE_PETKIT_PETS[0], seconds: lasted = 60 } = {}) {
      const at = seconds();
      for (const [deviceId, device] of pick(FEEDERS_WITH_RECORDS, id)) {
        device.eat.push({
          eventId: `${deviceId}-eat-${at}`,
          deviceId,
          petId: String(pet),
          eatStartTime: at - lasted,
          eatEndTime: at,
          duration: lasted,
          timestamp: at,
        });
      }
    },
    visit({ id, pet = FAKE_PETKIT_PETS[0], weight = 4300 } = {}) {
      const at = seconds();
      for (const [deviceId, device] of pick(LITTERS_WITH_RECORDS, id)) {
        const content = { timeIn: at - 90, timeOut: at, petWeight: weight };
        const shared = { petId: pet, petName: 'Pixel', duration: 90, content };
        device.visits.push({
          ...shared,
          eventId: `${deviceId}-visit-${at}`,
          deviceId,
          timestamp: at,
        });
        device.graph.push({
          ...shared,
          eventId: `${deviceId}-graph-${at}`,
          time: at - 90,
        });
      }
    },
    setState(id, fields) {
      const current = details.get(String(id));
      if (!current) throw new Error(`no fake PetKit device ${id}`);
      const state = isRecord(current.state) ? current.state : {};
      details.patch(String(id), { state: { ...state, ...fields } });
    },
    expireSessions() {
      sessions.clear();
    },
    setRefusingLogin(value) {
      refusingLogin = value;
      if (value) sessions.clear();
    },
    setReshaped(value) {
      reshaped = value;
    },
    state() {
      return {
        refusingLogin,
        reshaped,
        sessions: sessions.size,
        devices: [...devices].map(([id, device]) => ({
          id,
          type: device.type,
          feed: device.feed.length,
          eat: device.eat.length,
          visits: device.visits.length,
        })),
      };
    },
  };
}

/** PetKit's scenario switches, by the name the control route and CLI use. */
export function petKitControls(
  cloud: PetKitFakeCloud,
  timers: ControlTimers,
): FakeCloudControls {
  const id = (params: URLSearchParams) => numberParam(params, 'id');
  return {
    feed: (params) => {
      cloud.feed({ id: id(params), amount: numberParam(params, 'amount') });
      return `fed on ${id(params) ?? 'every feeder'}`;
    },
    'feed-every': (params) => {
      const minutes = numberParam(params, 'minutes') ?? 0;
      const target = id(params);
      timers.every('feed', minutes, () => cloud.feed({ id: target }));
      if (minutes <= 0) return 'stopped feeding';
      return `feeding every ${minutes} min on ${target ?? 'every feeder'}`;
    },
    eat: (params) => {
      cloud.eat({
        id: id(params),
        pet: numberParam(params, 'pet'),
        seconds: numberParam(params, 'seconds'),
      });
      return `ate at ${id(params) ?? 'every feeder'}`;
    },
    visit: (params) => {
      cloud.visit({
        id: id(params),
        pet: numberParam(params, 'pet'),
        weight: numberParam(params, 'weight'),
      });
      return `visit at ${id(params) ?? 'every litter box'}`;
    },
    state: (params) => {
      const target = id(params);
      if (target === undefined) return undefined;
      const fields = fieldParams(params, 'id');
      cloud.setState(target, fields);
      return `${target} state ${JSON.stringify(fields)}`;
    },
    'expire-session': () => {
      cloud.expireSessions();
      return 'sessions expired';
    },
    'refuse-login': (params) => {
      cloud.setRefusingLogin(onParam(params));
      return `refusing login ${onParam(params) ? 'on' : 'off'}`;
    },
    reshape: (params) => {
      cloud.setReshaped(onParam(params));
      return `reshaped records ${onParam(params) ? 'on' : 'off'}`;
    },
  };
}
