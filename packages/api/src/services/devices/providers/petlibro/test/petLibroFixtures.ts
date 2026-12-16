import { isRecord } from 'shared';

/**
 * Synthesized PetLibro payloads. Nobody here has an account, so these are
 * shaped after what the community Home Assistant integration
 * (jjjonesjr33/petlibro at 132e68d22898467b6b7da9db46e1d8da056a0d31) reads off
 * each endpoint, not captured from the cloud.
 */

export const FEEDER_SN = 'AF0300000000001';
export const FOUNTAIN_SN = 'PLWF1050000000002';

export const DEVICE_LIST = [
  {
    deviceSn: FEEDER_SN,
    name: 'Kitchen feeder',
    productName: 'Granary Smart Feeder',
    productIdentifier: 'PLAF103',
    mac: '00:00:00:00:00:01',
    softwareVersion: '1.0.0',
    hardwareVersion: '1.0.0',
    shareId: null,
    deviceShareState: 3,
  },
  {
    deviceSn: FOUNTAIN_SN,
    name: '',
    productName: 'Dockstream Smart RFID Fountain',
    productIdentifier: 'PLWF105',
  },
  {
    deviceSn: 'PLXX0000000003',
    name: 'Mystery',
    productName: 'Some Future Gadget',
  },
];

export const PET_LIST = [
  { id: 101, name: 'Jazz', type: 2, rfid: 'A1B2C3' },
  { id: 102, name: 'Luna', type: 2, rfid: null },
];

/**
 * One work record day bucket, as `/device/workRecord/list` groups them. Records
 * are loosely typed so a test can send one the client should refuse.
 */
export function workRecordDay(records: Array<Record<string, unknown>>) {
  return {
    workRecords: records.map((record) => ({
      id: `record-${String(record.recordTime)}`,
      type: 'GRAIN_OUTPUT_SUCCESS',
      ...record,
    })),
  };
}

export function envelope(data: unknown, code = 0): Response {
  return new Response(
    JSON.stringify({ code, msg: code === 0 ? 'success' : 'error', data }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  );
}

export interface SeenRequest {
  path: string;
  body: Record<string, unknown>;
  headers: Headers;
}

/** Answers one request to a path, given its JSON body and headers. */
export type PetLibroHandler = (
  body: Record<string, unknown>,
  headers: Headers,
) => Response;

/**
 * A `fetch` that answers by path. A path without a handler fails the test
 * loudly instead of letting a request the test did not plan for through.
 */
export function petLibroCloud(handlers: Record<string, PetLibroHandler>) {
  const seen: SeenRequest[] = [];
  const fetchImpl = async (
    input: string | URL | Request,
    init?: RequestInit,
  ): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : input);
    const raw = typeof init?.body === 'string' ? JSON.parse(init.body) : {};
    const body: Record<string, unknown> = isRecord(raw) ? raw : {};
    const headers = new Headers(init?.headers);
    seen.push({ path: url.pathname, body, headers });
    const handler = handlers[url.pathname];
    if (!handler) throw new Error(`unexpected PetLibro call ${url.pathname}`);
    return handler(body, headers);
  };
  return { fetchImpl, seen };
}
