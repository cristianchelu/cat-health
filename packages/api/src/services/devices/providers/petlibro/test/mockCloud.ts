import { randomUUID } from 'node:crypto';
import { getISODay, format } from 'date-fns';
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
  LiveStates,
  shifted,
  shiftToNow,
} from '../../../../../../test/helpers/mockCloud/replayState.ts';
import {
  ControlTimers,
  fieldParams,
  numberParam,
  onParam,
  serveMockCloud,
  type MockCloudControls,
  type MockCloudPanel,
  type PanelDevice,
} from '../../../../../../test/helpers/mockCloud/mockCloudServer.ts';

/**
 * A PetLibro cloud that answers from the redacted community captures in
 * `../captures/`, for tests and for the dev server in
 * `src/scripts/mock-clouds/petlibro.ts`, on the shared mock cloud. Where a
 * model has no capture of an endpoint it borrows the nearest one;
 * `../captures/README.md` lists which.
 */

const CAPTURES = new URL('../captures/', import.meta.url);

function capture(name: string): Json {
  return readCapture(CAPTURES, name);
}

function dataObject(envelope: Json): Json {
  return isRecord(envelope.data) ? envelope.data : {};
}

/** PETLIBRO's envelope codes the mock answers with; its own literals, never the provider's constants. */
const OK = 0;
const NOT_YET_LOGIN = 1009;

function ok(data: unknown): Response {
  return jsonResponse({ code: OK, msg: null, data });
}

function refused(code: number, msg: string): Response {
  return jsonResponse({ code, msg, data: null });
}

/** What the cloud answers a request missing a field (upstream PR #328). */
const INVALID_REQUEST = 1002;
/** The device was busy, refused or did not answer a command (PETLIBRO API specification). */
const DEVICE_SERVICE_CALL_ERROR = 1403;

/** The work record type of the captured PLAF301 dispense. */
const DISPENSE_RECORD_TYPE = 'GRAIN_OUTPUT_SUCCESS';

/** The household's feeders, both of which file work records for a dispense. */
const FEEDERS_FILING_WORK_RECORDS: ReadonlySet<string> = new Set([
  'One RFID Smart Feeder',
  'Granary 2 Vision',
]);

export const MOCK_FEEDER_SN = 'AF0601FAKE000001';
export const MOCK_VISION_FEEDER_SN = 'AF0001FAKE000002';
export const MOCK_FOUNTAIN_SN = 'WF0101FAKE000003';
export const MOCK_LITTER_BOX_SN = 'LB01FAKE00000004';

interface MockDevice {
  /** The device's `/device/device/list` entry. */
  listing: Json;
  /** `/device/device/realInfo` data, with the serial put back as this device's. */
  realInfo: Json;
  /** `/data/data/realInfo` data; `null` where no capture exists. */
  dataRealInfo: Json | null;
  /** Flattened work records, each with a numeric `recordTime`. */
  workRecords: Json[];
}

const RECORD_TIMES = ['recordTime', 'createTime'];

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
  const shift = shiftToNow(times, now);
  return records.map((record) => moved(record, shift));
}

/** A record moved in time, with the app's formatted time written to match. */
function moved(record: Json, shift: number): Json {
  const out = shifted(record, RECORD_TIMES, shift);
  if (typeof out.recordTime === 'number') {
    out.formatRecordTime = format(out.recordTime, 'yyyy-MM-dd HH:mm');
  }
  return out;
}

function household(now: number): Map<string, MockDevice> {
  const fountainListing = objects(capture('device-list.plwf105.json').data)[0];
  const cameraFeederInfo = dataObject(capture('device-realinfo.plaf203.json'));

  const devices: Array<[string, MockDevice]> = [
    [
      MOCK_FEEDER_SN,
      {
        listing: capture('device-list-item.plaf301.json'),
        realInfo: asDevice(cameraFeederInfo, MOCK_FEEDER_SN),
        dataRealInfo: null,
        workRecords: replayedRecords(now),
      },
    ],
    [
      MOCK_VISION_FEEDER_SN,
      {
        // Assembled: no account has posted a Granary 2 Vision listing.
        listing: {
          deviceSn: MOCK_VISION_FEEDER_SN,
          name: 'Study feeder',
          productIdentifier: 'PLAF205',
          productName: 'Granary 2 Vision',
          online: true,
        },
        realInfo: asDevice(cameraFeederInfo, MOCK_VISION_FEEDER_SN),
        dataRealInfo: dataObject(capture('data-realinfo.plaf205.json')),
        workRecords: [],
      },
    ],
    [
      MOCK_FOUNTAIN_SN,
      {
        listing: fountainListing ?? {},
        realInfo: dataObject(capture('device-realinfo.plwf105.json')),
        dataRealInfo: null,
        workRecords: [],
      },
    ],
    [
      MOCK_LITTER_BOX_SN,
      {
        // Assembled: no account has posted a Luma listing.
        listing: {
          deviceSn: MOCK_LITTER_BOX_SN,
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
      },
    ],
  ];
  return new Map(devices);
}

/** Whether a device files a work record for each dispense. */
function dispenses(device: MockDevice): boolean {
  const product = device.listing.productName;
  return (
    typeof product === 'string' && FEEDERS_FILING_WORK_RECORDS.has(product)
  );
}

/**
 * Records in the window a request names, newest first and at most `size`
 * of them, in day buckets, counting `size` in records as the client expects.
 */
function workRecordDays(device: MockDevice, body: Json): Json[] | null {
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

export interface PetLibroMockCloud {
  /** The answer for one request, for the dev server. */
  handle(request: MockRequest): Response | undefined;
  /** A `fetch` over the same routes, for `mock.method(globalThis, 'fetch', …)`. */
  readonly fetchImpl: typeof fetch;
  /** Serials of the devices the account lists. */
  readonly serials: readonly string[];
  /** Files a completed dispense on one feeder, or on every one that files them. */
  dispense(options?: { sn?: string; portions?: number }): void;
  setOnline(sn: string, online: boolean): void;
  /** Lists the device on the account again, or takes it off as removing it in the app does. */
  setOnAccount(sn: string, onAccount: boolean): void;
  /** The devices as the control panel draws them. */
  panelDevices(): PanelDevice[];
  /** Overrides fields of one device's `realInfo`, as a changed sensor would. */
  setRealInfo(sn: string, fields: Json): void;
  /** The same, for its `/data/data/realInfo`. */
  setDataRealInfo(sn: string, fields: Json): void;
  /** Serves the work record days wrapped in an object, the way the pet list wraps its pets. */
  setReshaped(reshaped: boolean): void;
  /** Revokes every token and answers each login with the captured refusal. */
  setRefusingLogin(refusing: boolean): void;
  /** Answers every device command as the device being busy. */
  setRefusingCommands(refusing: boolean): void;
  /** What the scenarios have changed, for the dev server's state route. */
  state(): Json;
}

export function createPetLibroMockCloud(
  options: { now?: () => number } = {},
): PetLibroMockCloud {
  const now = options.now ?? Date.now;
  const devices = household(now());
  const live = new LiveStates(
    [...devices].map(([sn, device]) => [
      sn,
      { ...device.realInfo, online: true },
    ]),
  );
  const data = new LiveStates(
    [...devices].flatMap(([sn, device]) =>
      device.dataRealInfo ? [[sn, device.dataRealInfo] as const] : [],
    ),
  );
  const tokens = new Set<string>();
  const removed = new Set<string>();
  let reshaped = false;
  let refusingLogin = false;
  let refusingCommands = false;

  /** The captured dispense, which every scripted one is a moved copy of. */
  const template =
    [...devices.values()]
      .flatMap((device) => device.workRecords)
      .find((record) => record.type === DISPENSE_RECORD_TYPE) ?? {};

  const online = (sn: string) => live.get(sn)?.online === true;

  /** Answers with `answer` for a token a login minted, else as an expired session. */
  const authed =
    (answer: (body: Json) => Response) =>
    ({ body, headers }: MockRequest) => {
      const token = headers.get('token');
      if (!token || !tokens.has(token)) {
        return refused(NOT_YET_LOGIN, 'NOT_YET_LOGIN');
      }
      return answer(body);
    };

  /** Answers for the device a request names. */
  const forDevice = (
    answer: (sn: string, device: MockDevice, body: Json) => Response,
  ) =>
    authed((body) => {
      const sn = String(body.deviceSn ?? body.id);
      const device = devices.get(sn);
      if (!device || removed.has(sn)) {
        return refused(INVALID_REQUEST, 'Invalid request');
      }
      return answer(sn, device, body);
    });

  /** The captured dispense, moved to now and filed by one feeder or every one. */
  const fileDispense = (
    sn: string | undefined,
    portions: number,
    overrides: Json = {},
  ) => {
    const shift = now() - Number(template.recordTime);
    for (const [deviceSn, device] of feeders(sn)) {
      const record = {
        ...template,
        id: randomUUID().replaceAll('-', ''),
        deviceSn,
        expectGrainNum: portions,
        actualGrainNum: portions,
        ...overrides,
      };
      device.workRecords.push(moved(record, shift));
    }
  };

  /** A device command: refused while commands are, otherwise run and answered with no payload. */
  const command = (run: (sn: string, body: Json) => void) =>
    forDevice((sn, _device, body) => {
      if (refusingCommands) {
        return refused(DEVICE_SERVICE_CALL_ERROR, 'DEVICE_SERVICE_CALL_ERROR');
      }
      run(sn, body);
      return ok(null);
    });

  const routes: MockRoute[] = [
    {
      path: '/member/auth/login',
      answer: () => {
        if (refusingLogin) {
          return jsonResponse(capture('login.illegal-password.json'));
        }
        const token = `mock-${randomUUID()}`;
        tokens.add(token);
        const login = capture('login.json');
        return jsonResponse({
          ...login,
          data: { ...dataObject(login), token },
        });
      },
    },
    {
      path: '/device/device/list',
      answer: authed(() =>
        ok(
          [...devices]
            .filter(([sn]) => !removed.has(sn))
            .map(([sn, device]) => ({
              ...device.listing,
              online: online(sn),
            })),
        ),
      ),
    },
    {
      path: '/device/device/realInfo',
      answer: forDevice((sn) => ok(live.get(sn))),
    },
    {
      path: '/data/data/realInfo',
      answer: forDevice((sn) => ok(data.get(sn) ?? null)),
    },
    {
      path: '/device/device/manualFeeding',
      answer: command((sn, body) => {
        // A dispense the owner asked for, not one the feeding plan ran.
        fileDispense(sn, Number(body.grainNum ?? 1), { eventType: null });
      }),
    },
    {
      path: '/device/device/desiccantReset',
      answer: command((sn) => {
        const cycle = live.get(sn)?.changeDesiccantFrequency;
        live.patch(sn, {
          remainingDesiccantDays: typeof cycle === 'number' ? cycle : 30,
        });
      }),
    },
    {
      path: '/device/device/bowlWeightClear',
      answer: command((sn) => {
        if (data.get(sn)) data.patch(sn, { weight: 0 });
      }),
    },
    {
      path: '/member/pet/list',
      answer: authed(() => jsonResponse(capture('pet-list.json'))),
    },
    {
      path: '/device/workRecord/list',
      answer: forDevice((_sn, device, body) => {
        const days = workRecordDays(device, body);
        if (!days) return refused(INVALID_REQUEST, 'Invalid request');
        if (reshaped) return ok({ list: days });
        return ok(days);
      }),
    },
  ];
  const cloud = createMockCloud('PetLibro', routes);

  const known = (sn: string) => {
    if (!devices.has(sn)) throw new Error(`no mock device ${sn}`);
    return sn;
  };
  const feeders = (sn?: string) =>
    [...devices].filter(
      ([deviceSn, device]) =>
        dispenses(device) && (sn === undefined || sn === deviceSn),
    );

  return {
    handle: cloud.handle,
    fetchImpl: cloud.fetchImpl,
    serials: [...devices.keys()],
    dispense({ sn, portions = 1 } = {}) {
      fileDispense(sn, portions);
    },
    setOnline(sn, value) {
      live.patch(known(sn), { online: value });
    },
    setOnAccount(sn, onAccount) {
      if (onAccount) removed.delete(known(sn));
      else removed.add(known(sn));
    },
    panelDevices() {
      return [...devices].map(([sn, device]) => {
        const product = String(device.listing.productIdentifier ?? '');
        return {
          id: sn,
          name: String(device.listing.name ?? sn),
          model: product,
          onAccount: !removed.has(sn),
          online: online(sn),
          fields: Object.fromEntries(
            Object.entries(live.get(sn) ?? {}).filter(
              ([key]) => key !== 'online',
            ),
          ),
          presets: PRESETS[product.slice(0, 4)] ?? [],
          actions: dispenses(device) ? ['dispense'] : [],
        };
      });
    },
    setRealInfo(sn, fields) {
      live.patch(known(sn), fields);
    },
    setDataRealInfo(sn, fields) {
      data.patch(known(sn), fields);
    },
    setReshaped(value) {
      reshaped = value;
    },
    setRefusingCommands(value) {
      refusingCommands = value;
    },
    setRefusingLogin(value) {
      refusingLogin = value;
      if (value) tokens.clear();
    },
    state() {
      return {
        reshaped,
        refusingLogin,
        refusingCommands,
        devices: [...devices].map(([sn, device]) => ({
          sn,
          productName: device.listing.productName,
          onAccount: !removed.has(sn),
          online: online(sn),
          workRecords: device.workRecords.length,
        })),
      };
    },
  };
}

type Presets = PanelDevice['presets'];

/** Ready-made sensor changes by product line, in the `realInfo` fields the provider reads. */
const PRESETS: Record<string, Presets> = {
  PLAF: [
    { label: 'Food low', fields: { surplusGrain: false } },
    { label: 'Food full', fields: { surplusGrain: true } },
    { label: 'Food jammed', fields: { grainOutletState: false } },
    { label: 'Jam cleared', fields: { grainOutletState: true } },
    { label: 'On battery', fields: { powerMode: 2, electricQuantity: 40 } },
    { label: 'On mains', fields: { powerMode: 1 } },
    { label: 'Desiccant due', fields: { remainingDesiccantDays: 0 } },
    { label: 'Fresh desiccant', fields: { remainingDesiccantDays: 30 } },
  ],
  PLWF: [
    { label: 'Water low', fields: { weightPercent: 8 } },
    { label: 'Water full', fields: { weightPercent: 95 } },
    { label: 'Filter due', fields: { remainingReplacementDays: 0 } },
    { label: 'Clean due', fields: { remainingCleaningDays: 0 } },
  ],
  PLLB: [
    { label: 'Litter low', fields: { warehouseSurplusGrain: 'LOW' } },
    { label: 'Litter refilled', fields: { warehouseSurplusGrain: 'GOOD' } },
    { label: 'Bin full', fields: { rubbishFullState: true } },
    { label: 'Bin emptied', fields: { rubbishFullState: false } },
    { label: 'Bin out', fields: { rubbishInplaceState: false } },
    { label: 'Bin back', fields: { rubbishInplaceState: true } },
    { label: 'Door error', fields: { barnDoorError: true } },
    { label: 'Stopped working', fields: { deviceStoppedWorking: true } },
    {
      label: 'Clear faults',
      fields: { barnDoorError: false, deviceStoppedWorking: false },
    },
  ],
};

/** The control panel's view of the mock cloud: devices by serial, edited through `real-info`. */
export function petLibroPanel(cloud: PetLibroMockCloud): MockCloudPanel {
  return {
    title: 'PETLIBRO',
    devices: () => cloud.panelDevices(),
    fieldsControl: 'real-info',
    accountControl: 'account',
    onlineControl: 'online',
    baseUrlEnv: 'PETLIBRO_API_BASE_URL',
  };
}

/** PetLibro's scenario switches, by the name the control route and CLI use. */
export function petLibroControls(
  cloud: PetLibroMockCloud,
  timers: ControlTimers,
): MockCloudControls {
  return {
    dispense: {
      label: 'Dispense',
      device: 'sn',
      params: [{ name: 'portions', kind: 'number', placeholder: 'portions' }],
      run: (params) => {
        const sn = params.get('sn') ?? undefined;
        cloud.dispense({ sn, portions: numberParam(params, 'portions') });
        return `dispensed on ${sn ?? 'every feeder'}`;
      },
    },
    'dispense-every': {
      label: 'Dispense every (0 stops)',
      params: [{ name: 'minutes', kind: 'number', placeholder: 'minutes' }],
      run: (params) => {
        const sn = params.get('sn') ?? undefined;
        const minutes = numberParam(params, 'minutes') ?? 0;
        const portions = numberParam(params, 'portions');
        timers.every('dispense', minutes, () =>
          cloud.dispense({ sn, portions }),
        );
        if (minutes <= 0) return 'stopped dispensing';
        return `dispensing every ${minutes} min on ${sn ?? 'every feeder'}`;
      },
    },
    offline: {
      label: 'Offline for',
      device: 'sn',
      params: [{ name: 'minutes', kind: 'number', placeholder: 'minutes' }],
      run: (params) => {
        const target = params.get('sn') ?? cloud.serials[0];
        if (!target) return undefined;
        cloud.setOnline(target, false);
        const minutes = numberParam(params, 'minutes');
        if (minutes == null) return `${target} offline`;
        timers.after(minutes, () => cloud.setOnline(target, true));
        return `${target} offline for ${minutes} min`;
      },
    },
    online: {
      label: 'Online',
      device: 'sn',
      toggle: true,
      run: (params) => {
        const target = params.get('sn') ?? cloud.serials[0];
        if (!target) return undefined;
        cloud.setOnline(target, onParam(params));
        return `${target} ${onParam(params) ? 'online' : 'offline'}`;
      },
    },
    account: {
      label: 'On the account',
      device: 'sn',
      toggle: true,
      run: (params) => {
        const sn = params.get('sn');
        if (!sn) return undefined;
        cloud.setOnAccount(sn, onParam(params));
        return `${sn} ${onParam(params) ? 'added to' : 'removed from'} the account`;
      },
    },
    'real-info': {
      label: 'Set fields',
      device: 'sn',
      run: (params) => {
        const sn = params.get('sn');
        if (!sn) return undefined;
        const fields = fieldParams(params, 'sn');
        cloud.setRealInfo(sn, fields);
        return `${sn} realInfo ${JSON.stringify(fields)}`;
      },
    },
    reshape: {
      label: 'Reshape records',
      toggle: true,
      isOn: () => cloud.state().reshaped === true,
      run: (params) => {
        cloud.setReshaped(onParam(params));
        return `reshaped work records ${onParam(params) ? 'on' : 'off'}`;
      },
    },
    'refuse-commands': {
      label: 'Refuse commands',
      toggle: true,
      isOn: () => cloud.state().refusingCommands === true,
      run: (params) => {
        cloud.setRefusingCommands(onParam(params));
        return `refusing commands ${onParam(params) ? 'on' : 'off'}`;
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
  };
}

/** The mock cloud over HTTP, for tests that go through a real socket. */
export async function servePetLibroMockCloud(
  cloud: PetLibroMockCloud,
  options: { port?: number } = {},
) {
  const timers = new ControlTimers();
  return serveMockCloud(
    {
      handle: cloud.handle,
      state: cloud.state,
      controls: petLibroControls(cloud, timers),
      panel: petLibroPanel(cloud),
    },
    { port: options.port, timers },
  );
}
