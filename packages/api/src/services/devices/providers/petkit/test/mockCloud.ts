import { randomUUID } from 'node:crypto';
import { format } from 'date-fns';
import { isRecord } from 'shared';

import {
  createMockCloud,
  jsonResponse,
  objects,
  readCapture,
  type MockRequest,
  type MockRoute,
  type Json,
} from '../../../../../../test/helpers/mockCloud/mockCloud.ts';
import {
  ControlTimers,
  fieldParams,
  numberParam,
  onParam,
  type MockCloudControls,
  type MockCloudPanel,
  type PanelDevice,
} from '../../../../../../test/helpers/mockCloud/mockCloudServer.ts';
import {
  LiveStates,
  shifted,
  shiftToNow,
} from '../../../../../../test/helpers/mockCloud/replayState.ts';

/**
 * A PetKit cloud built from py-petkit-api's response models and the PetKit
 * fixtures, for tests and the dev server in `src/scripts/mock-clouds/petkit.ts`.
 * `../captures/README.md` says where each reply comes from. Region lookup and
 * login are mocked; MQTT and Agora are not, so those requests go unanswered.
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

export const MOCK_PETKIT_PETS = [70201, 70202] as const;
export const MOCK_PETKIT_DEVICE_IDS = {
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

interface MockDevice {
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

/**
 * What a refill sets on a feeder: the D4H's one hopper, or the D4SH hoppers
 * `noRemind` names (1, 2, or 3 for both), back to sufficient.
 */
function refilledFields(type: string, hoppers: number): Json {
  if (type !== 'd4sh') return { food: 2 };
  return {
    ...(hoppers === 1 || hoppers === 3 ? { food1: 2 } : {}),
    ...(hoppers === 2 || hoppers === 3 ? { food2: 2 } : {}),
  };
}

/** A record as one device files it: its id, the account's first pet, a unique event id. */
function asDevicesRecord(record: Json, deviceId: number, petKey: string): Json {
  return {
    ...record,
    ...('deviceId' in record ? { deviceId } : {}),
    ...(petKey in record ? { [petKey]: String(MOCK_PETKIT_PETS[0]) } : {}),
    ...('petName' in record ? { petName: 'Pixel' } : {}),
    eventId: `${deviceId}-${String(record.eventId ?? randomUUID())}`,
  };
}

function household(nowSeconds: number): Map<number, MockDevice> {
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
    Object.entries(MOCK_PETKIT_DEVICE_IDS).map(([type, id]) => {
      const device: MockDevice = {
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

export interface PetKitMockCloud {
  handle(request: MockRequest): Response | undefined;
  fetchImpl: typeof fetch;
  seen: MockRequest[];
  deviceIds: readonly number[];
  /** A dispense finished now on one feeder, or on every feeder that keeps records. */
  feed(options?: { id?: number; amount?: number }): void;
  /** A pet ate at one feeder, or at every one, for `seconds` ending now. */
  eat(options?: { id?: number; pet?: number; seconds?: number }): void;
  /** A pet left one litter box, or every one, now. */
  visit(options?: { id?: number; pet?: number; weight?: number }): void;
  /** Lays fields over a device's detail `state`, as a changed sensor would. */
  setState(id: number, fields: Json): void;
  /** Lists the device on the account again, or takes it off as removing it in the app does. */
  setOnAccount(id: number, onAccount: boolean): void;
  /** The devices as the control panel draws them. */
  panelDevices(): PanelDevice[];
  /** Ends every session, as a login on the phone does. */
  expireSessions(): void;
  setRefusingLogin(refusing: boolean): void;
  /** Answers feeder and litter records with an object where a list was. */
  setReshaped(reshaped: boolean): void;
  state(): Json;
}

export function createPetKitMockCloud(
  options: { now?: () => number } = {},
): PetKitMockCloud {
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
  const removed = new Set<number>();
  let refusingLogin = false;
  let reshaped = false;

  const authed =
    (answer: (request: MockRequest) => Response) => (request: MockRequest) => {
      const session =
        request.headers.get('f-session') ?? request.headers.get('x-session');
      if (!session || !sessions.has(session)) {
        return refused(SESSION_EXPIRED, 'session expired');
      }
      return answer(request);
    };

  /** Answers for the device a request names by `id` or `deviceId`. */
  const forDevice = (
    answer: (id: number, device: MockDevice, request: MockRequest) => Response,
  ) =>
    authed((request) => {
      const id = Number(
        request.query.get('id') ?? request.query.get('deviceId'),
      );
      const device = devices.get(id);
      if (!device || removed.has(id)) {
        return refused(DEVICE_NOT_FOUND, 'device not found');
      }
      return answer(id, device, request);
    });

  const detail = forDevice((id) => ok(details.get(String(id))));

  const setDetailState = (id: number, fields: Json) => {
    const current = details.get(String(id));
    if (!current) throw new Error(`no mock PetKit device ${id}`);
    const state = isRecord(current.state) ? current.state : {};
    details.patch(String(id), { state: { ...state, ...fields } });
  };

  const listed = (entry: Json, idKey: string) =>
    !removed.has(Number(entry[idKey]));

  /** The family list with the removed devices left out. */
  const familyList = () =>
    objects(reply('family-list.json')).map((family) => ({
      ...family,
      deviceList: objects(family.deviceList).filter((device) =>
        listed(device, 'deviceId'),
      ),
    }));

  /** The roster, which lists the fountain too, with the removed devices left out. */
  const roster = () => {
    const captured = reply('device-roster.json');
    const devicesListed = objects(isRecord(captured) ? captured.devices : []);
    return {
      devices: devicesListed.filter((device) => listed(device, 'id')),
    };
  };

  const routes: MockRoute[] = [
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
        const id = `mock-${randomUUID()}`;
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
      answer: authed(() => ok(familyList())),
    },
    {
      method: 'POST',
      path: '/latest/discovery/device_roster_v2',
      answer: authed(() => ok(roster())),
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
      path: /^\/latest\/d4s?h\/added$/,
      answer: forDevice((id, device, request) => {
        const hoppers = Number(request.query.get('noRemind'));
        setDetailState(id, refilledFields(device.type, hoppers));
        return ok('success');
      }),
    },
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
  const cloud = createMockCloud('PetKit', routes);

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
    eat({ id, pet = MOCK_PETKIT_PETS[0], seconds: lasted = 60 } = {}) {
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
    visit({ id, pet = MOCK_PETKIT_PETS[0], weight = 4300 } = {}) {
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
    setState: setDetailState,
    setOnAccount(id, onAccount) {
      if (!devices.has(id)) throw new Error(`no mock PetKit device ${id}`);
      if (onAccount) removed.delete(id);
      else removed.add(id);
    },
    panelDevices() {
      return [...devices].map(([id, device]) => {
        const current = details.get(String(id)) ?? {};
        const state = isRecord(current.state) ? current.state : {};
        return {
          id: String(id),
          name: String(current.name ?? device.type),
          model: device.type.toUpperCase(),
          onAccount: !removed.has(id),
          online: state.pim !== 0,
          fields: state,
          presets: PRESETS[device.type] ?? [],
          actions: actionsFor(device.type),
        };
      });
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
          onAccount: !removed.has(id),
          feed: device.feed.length,
          eat: device.eat.length,
          visits: device.visits.length,
        })),
      };
    },
  };
}

type Presets = PanelDevice['presets'];

const FAULT_PRESETS: Presets = [
  { label: 'Fault', fields: { errorCode: 'moto' } },
  { label: 'Clear fault', fields: { errorCode: '' } },
];

const FEEDER_PRESETS: Presets = [
  { label: 'Desiccant due', fields: { desiccantLeftDays: 0 } },
  { label: 'Fresh desiccant', fields: { desiccantLeftDays: 30 } },
  { label: 'On battery', fields: { pim: 2, batteryPower: 1 } },
  { label: 'On mains', fields: { pim: 1 } },
  { label: 'Door blocked', fields: { errorCode: 'blk_d' } },
  { label: 'Food jammed', fields: { errorCode: 'blk_f' } },
  ...FAULT_PRESETS,
];

const LITTER_PRESETS: Presets = [
  { label: 'Litter low', fields: { sandLack: true } },
  { label: 'Litter refilled', fields: { sandLack: false } },
  { label: 'Bin full', fields: { boxFull: true } },
  { label: 'Bin emptied', fields: { boxFull: false } },
  ...FAULT_PRESETS,
];

/** Ready-made sensor changes per model, in the fields its detail carries. */
const PRESETS: Record<string, Presets> = {
  d4h: [
    { label: 'Hopper empty', fields: { food: 0 } },
    { label: 'Hopper low', fields: { food: 1 } },
    { label: 'Hopper full', fields: { food: 2 } },
    ...FEEDER_PRESETS,
  ],
  d4sh: [
    { label: 'Hopper 1 empty', fields: { food1: 0 } },
    { label: 'Hopper 2 empty', fields: { food2: 0 } },
    { label: 'Both refilled', fields: { food1: 2, food2: 2 } },
    ...FEEDER_PRESETS,
  ],
  t5: [
    { label: 'Bin out', fields: { boxState: 0 } },
    { label: 'Bin back', fields: { boxState: 1 } },
    { label: 'N50 due', fields: { deodorantLeftDays: 0 } },
    { label: 'Fresh N50', fields: { deodorantLeftDays: 30 } },
    ...LITTER_PRESETS,
  ],
  t6: [
    { label: 'N60 due', fields: { purificationLeftDays: 0 } },
    { label: 'Fresh N60', fields: { purificationLeftDays: 30 } },
    ...LITTER_PRESETS,
  ],
};

function actionsFor(type: string): string[] {
  if (FEEDERS_WITH_RECORDS.has(type)) return ['feed', 'eat'];
  if (LITTERS_WITH_RECORDS.has(type)) return ['visit'];
  return [];
}

/** The control panel's view of a PetKit mock: devices by id, edited through `state`. */
export function petKitPanel(cloud: PetKitMockCloud): MockCloudPanel {
  return {
    title: 'PetKit',
    devices: () => cloud.panelDevices(),
    fieldsControl: 'state',
    accountControl: 'account',
    onlineControl: 'online',
    baseUrlEnv: 'PETKIT_API_BASE_URL',
  };
}

/** PetKit's scenario switches, by the name the control route and CLI use. */
export function petKitControls(
  cloud: PetKitMockCloud,
  timers: ControlTimers,
): MockCloudControls {
  const id = (params: URLSearchParams) => numberParam(params, 'id');
  return {
    feed: {
      label: 'Dispense',
      device: 'id',
      params: [{ name: 'amount', kind: 'number', placeholder: 'grams' }],
      run: (params) => {
        cloud.feed({ id: id(params), amount: numberParam(params, 'amount') });
        return `fed on ${id(params) ?? 'every feeder'}`;
      },
    },
    'feed-every': {
      label: 'Dispense every (0 stops)',
      params: [{ name: 'minutes', kind: 'number', placeholder: 'minutes' }],
      run: (params) => {
        const minutes = numberParam(params, 'minutes') ?? 0;
        const target = id(params);
        timers.every('feed', minutes, () => cloud.feed({ id: target }));
        if (minutes <= 0) return 'stopped feeding';
        return `feeding every ${minutes} min on ${target ?? 'every feeder'}`;
      },
    },
    eat: {
      label: 'Pet eats',
      device: 'id',
      params: [
        { name: 'pet', kind: 'number', placeholder: 'cloud pet id' },
        { name: 'seconds', kind: 'number', placeholder: 'seconds' },
      ],
      run: (params) => {
        cloud.eat({
          id: id(params),
          pet: numberParam(params, 'pet'),
          seconds: numberParam(params, 'seconds'),
        });
        return `ate at ${id(params) ?? 'every feeder'}`;
      },
    },
    visit: {
      label: 'Pet visits',
      device: 'id',
      params: [
        { name: 'pet', kind: 'number', placeholder: 'cloud pet id' },
        { name: 'weight', kind: 'number', placeholder: 'grams' },
      ],
      run: (params) => {
        cloud.visit({
          id: id(params),
          pet: numberParam(params, 'pet'),
          weight: numberParam(params, 'weight'),
        });
        return `visit at ${id(params) ?? 'every litter box'}`;
      },
    },
    state: {
      label: 'Set fields',
      device: 'id',
      run: (params) => {
        const target = id(params);
        if (target === undefined) return undefined;
        const fields = fieldParams(params, 'id');
        cloud.setState(target, fields);
        return `${target} state ${JSON.stringify(fields)}`;
      },
    },
    account: {
      label: 'On the account',
      device: 'id',
      toggle: true,
      run: (params) => {
        const target = id(params);
        if (target === undefined) return undefined;
        cloud.setOnAccount(target, onParam(params));
        return `${target} ${onParam(params) ? 'added to' : 'removed from'} the account`;
      },
    },
    online: {
      label: 'Online',
      device: 'id',
      toggle: true,
      run: (params) => {
        const target = id(params);
        if (target === undefined) return undefined;
        cloud.setState(target, { pim: onParam(params) ? 1 : 0 });
        return `${target} ${onParam(params) ? 'online' : 'offline'}`;
      },
    },
    'expire-session': {
      label: 'Expire sessions',
      run: () => {
        cloud.expireSessions();
        return 'sessions expired';
      },
    },
    'refuse-login': {
      label: 'Refuse login',
      toggle: true,
      isOn: () => cloud.state().refusingLogin === true,
      run: (params) => {
        cloud.setRefusingLogin(onParam(params));
        return `refusing login ${onParam(params) ? 'on' : 'off'}`;
      },
    },
    reshape: {
      label: 'Reshape records',
      toggle: true,
      isOn: () => cloud.state().reshaped === true,
      run: (params) => {
        cloud.setReshaped(onParam(params));
        return `reshaped records ${onParam(params) ? 'on' : 'off'}`;
      },
    },
  };
}
