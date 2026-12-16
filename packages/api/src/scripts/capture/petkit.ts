/**
 * Records what PetKit's cloud answers for the account in PETKIT_USERNAME /
 * PETKIT_PASSWORD / PETKIT_REGION, for the replay cloud. Every call is a
 * read; the raw replies land in the gitignored `data/petkit-captures/<time>/`
 * and go through `redact-petkit.ts` before anything is committed.
 *
 *   npm run capture:petkit -w api
 *
 * Optional: PETKIT_TIMEZONE (an IANA zone, default Europe/Berlin).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { format } from 'date-fns';

import { PetKitClient } from '../../lib/petkit/client/PetKitClient.ts';
import { PetKitRequest } from '../../lib/petkit/client/PetKitRequest.ts';
import {
  isCameraLitter,
  buildDeviceDetailRequest,
  buildFeederRecordsRequest,
  buildLitterRecordsRequest,
} from '../../lib/petkit/devices/apiRoutes.ts';
import { isPetKitFeederType } from '../../lib/petkit/const/devices.ts';
import { isWaterFountainType } from '../../lib/petkit/const/fountain.ts';
import type { PetKitCloudDevice } from '../../lib/petkit/types/device.ts';

const username = process.env.PETKIT_USERNAME;
const password = process.env.PETKIT_PASSWORD;
const region = process.env.PETKIT_REGION;
const timezone = process.env.PETKIT_TIMEZONE ?? 'Europe/Berlin';
if (!username || !password || !region) {
  console.error('Set PETKIT_USERNAME, PETKIT_PASSWORD and PETKIT_REGION.');
  process.exit(1);
}

const outDir = resolve(
  import.meta.dirname,
  '../../../../../data/petkit-captures',
  format(new Date(), "yyyyMMdd'T'HHmmss"),
);
mkdirSync(outDir, { recursive: true });

let sequence = 0;

/**
 * A `fetch` that keeps every reply. The request is kept by method, path and
 * query only: the login body carries the password hash, so no body is kept.
 */
const recordingFetch: typeof fetch = async (input, init) => {
  const response = await fetch(input, init);
  const url = new URL(input instanceof Request ? input.url : String(input));
  const text = await response.clone().text();
  let body: unknown = text;
  try {
    body = JSON.parse(text);
  } catch {
    // Kept as text.
  }
  sequence += 1;
  const slug = url.pathname.replace(/^\/+/, '').replace(/[^\w.-]+/g, '_');
  const file = `${String(sequence).padStart(2, '0')}-${slug}.json`;
  writeFileSync(
    resolve(outDir, file),
    `${JSON.stringify(
      {
        request: {
          method: init?.method ?? 'GET',
          host: url.host,
          path: url.pathname,
          query: Object.fromEntries(url.searchParams),
        },
        status: response.status,
        body,
      },
      null,
      2,
    )}\n`,
  );
  console.log(`${file}  ${response.status}`);
  return response;
};

const client = new PetKitClient({
  username,
  password,
  region,
  timezone,
  fetchImpl: recordingFetch,
});

/** One read the client has no method for, under the account's session. */
async function read(path: string, params: Record<string, string | number>) {
  const request = new PetKitRequest({
    baseUrl: client.getBaseUrl(),
    timezone,
    fetchImpl: recordingFetch,
  });
  return request.request({
    method: 'POST',
    url: path,
    params,
    headers: await client.getSessionHeaders(),
  });
}

/** Runs one read, noting a failure instead of stopping the capture. */
async function attempt<T>(label: string, run: () => Promise<T>) {
  try {
    return await run();
  } catch (error) {
    console.warn(`${label} failed: ${String(error)}`);
    return undefined;
  }
}

/** The fountain's own data read; the BLE models answer `deviceData`, not `device_detail`. */
async function captureFountain(device: PetKitCloudDevice) {
  const type = device.deviceType;
  if (type === 'w7h') {
    await attempt(`${type} detail`, () =>
      read(`${type}/device_detail`, { id: device.deviceId }),
    );
    await attempt(`${type} records`, () =>
      read(`${type}/getDeviceRecord`, {
        timestamp: Math.floor(Date.now() / 1000),
        deviceId: device.deviceId,
        type: device.typeCode,
      }),
    );
    return;
  }
  const data = await attempt(`${type} data`, () =>
    read(`${type}/deviceData`, { id: device.deviceId }),
  );
  const userId =
    typeof data === 'object' && data !== null && 'userId' in data
      ? data.userId
      : undefined;
  if (
    type === 'ctw3' &&
    (typeof userId === 'string' || typeof userId === 'number')
  ) {
    await attempt(`${type} records`, () =>
      read(`${type}/getWorkRecord`, {
        day: format(new Date(), 'yyyyMMdd'),
        deviceId: device.deviceId,
        userId,
      }),
    );
  }
}

async function captureDevice(device: PetKitCloudDevice) {
  const type = device.deviceType;
  if (isWaterFountainType(type)) {
    await captureFountain(device);
    return;
  }
  const detail = buildDeviceDetailRequest(device);
  await attempt(`${type} detail`, () => read(detail.path, detail.params ?? {}));
  if (isPetKitFeederType(type)) {
    const records = buildFeederRecordsRequest(device);
    await attempt(`${type} records`, () =>
      read(records.path, records.params ?? {}),
    );
  } else if (isCameraLitter(type)) {
    const records = buildLitterRecordsRequest(device);
    await attempt(`${type} records`, () =>
      read(records.path, records.params ?? {}),
    );
  }
}

await client.login();
await client.getAccountData();
const devices = client.listDevices();
console.log(
  `devices: ${devices.map((d) => `${d.deviceType}/${d.typeCode}`).join(', ') || 'none'}`,
);
console.log(`pets: ${client.listPets().length}`);
for (const device of devices) await captureDevice(device);

console.log(`\nRaw replies are in ${outDir}`);
console.log('They hold your account ids; redact them before sharing:');
console.log(`  npm run redact:petkit -w api -- ${outDir}`);
