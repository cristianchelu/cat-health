import assert from 'node:assert/strict';
import { afterEach, describe, it, mock } from 'node:test';

import { PetKitClient } from '../../../../../lib/petkit/client/PetKitClient.ts';
import { PetKitAuthenticationError } from '../../../../../lib/petkit/errors.ts';
import type { PetKitCloudDevice } from '../../../../../lib/petkit/types/device.ts';
import type { SkippedItem } from '../../../../../lib/responseShape.ts';
import { mapPetKitCloudDeviceToDiscovery } from '../discovery.ts';
import { FAKE_PETKIT_DEVICE_IDS, createPetKitFakeCloud } from './fakeCloud.ts';

const PASSPORT = 'http://petkit.fake/';

/** Noon today, so the replayed records and the client's "today" share a day. */
const NOON = new Date().setHours(12, 0, 0, 0);

function fakeAccount() {
  const cloud = createPetKitFakeCloud({ now: () => NOON });
  mock.method(globalThis, 'fetch', cloud.fetchImpl);
  const skipped: SkippedItem[] = [];
  const client = new PetKitClient({
    username: 'cat@example.com',
    password: 'secret',
    timezone: 'UTC',
    passportUrl: PASSPORT,
    onItemSkipped: (item) => skipped.push(item),
  });
  return { cloud, client, skipped };
}

async function deviceOfType(client: PetKitClient, type: string) {
  await client.getAccountData();
  const device = client
    .listDevices()
    .find((candidate) => candidate.deviceType === type);
  assert.ok(device, `no fake ${type}`);
  return device;
}

describe('PetKit replies built from the upstream models', () => {
  afterEach(() => mock.restoreAll());

  it('logs in at the gateway the region lookup names', async () => {
    const { client } = fakeAccount();

    await client.login();

    assert.equal(client.getBaseUrl(), 'http://petkit.fake/latest/');
  });

  it('lists every device on the account, the fountain from the roster', async () => {
    const { client, skipped } = fakeAccount();

    await client.getAccountData();

    assert.deepEqual(
      client.listDevices().map((device) => device.deviceType),
      ['t5', 't6', 'd4h', 'd4sh', 'd4s', 'w5'],
    );
    assert.deepEqual(skipped, []);
  });

  it('offers the camera litter boxes and feeders, and no other device', async () => {
    const { client } = fakeAccount();
    await client.getAccountData();
    const catalog = await client.getDeviceModels();

    const offered = client
      .listDevices()
      .map((device) => mapPetKitCloudDeviceToDiscovery(device, catalog))
      .map((device) => [device.modelName, device.supported]);

    assert.deepEqual(offered, [
      ['PUROBOT MAX PRO', true],
      ['PUROBOT ULTRA', true],
      ['YUMSHARE SOLO', true],
      ['YUMSHARE DUAL-HOPPER', true],
      ['FRESH ELEMENT GEMINI', false],
      ['EVERSWEET 3 PRO UVC', false],
    ]);
  });

  it("reads each litter box's and feeder's detail", async () => {
    const { client } = fakeAccount();
    await client.getAccountData();
    const devices = client.listDevices();
    const of = (type: string): PetKitCloudDevice => {
      const device = devices.find((candidate) => candidate.deviceType === type);
      assert.ok(device);
      return device;
    };

    const details = await Promise.all([
      client.getLitter(of('t5')),
      client.getLitter(of('t6')),
      client.getFeeder(of('d4h')),
      client.getFeeder(of('d4sh')),
      client.getFeeder(of('d4s')),
    ]);

    assert.deepEqual(
      details.map((detail) => detail.id),
      [
        FAKE_PETKIT_DEVICE_IDS.t5,
        FAKE_PETKIT_DEVICE_IDS.t6,
        FAKE_PETKIT_DEVICE_IDS.d4h,
        FAKE_PETKIT_DEVICE_IDS.d4sh,
        FAKE_PETKIT_DEVICE_IDS.d4s,
      ],
    );
  });

  it("reads a feeder's records for today, a scripted dispense included", async () => {
    const { cloud, client, skipped } = fakeAccount();
    const feeder = await deviceOfType(client, 'd4h');
    cloud.feed({ id: FAKE_PETKIT_DEVICE_IDS.d4h, amount: 20 });

    const records = await client.getFeederRecords(feeder);

    assert.deepEqual(
      [records.eatRecords.length, records.dispenseRecords.length],
      [1, 2],
    );
    assert.deepEqual(skipped, []);
  });

  it("reads a litter box's visits and pet-out graph", async () => {
    const { cloud, client, skipped } = fakeAccount();
    const litter = await deviceOfType(client, 't6');
    cloud.visit({ id: FAKE_PETKIT_DEVICE_IDS.t6 });

    const [visits, graph] = await Promise.all([
      client.getLitterVisitRecords(litter),
      client.getLitterPetOutGraph(litter),
    ]);

    assert.deepEqual([visits.length, graph.length], [2, 2]);
    assert.deepEqual(skipped, []);
  });

  it('logs in again when another login ended the session', async () => {
    const { cloud, client } = fakeAccount();
    const feeder = await deviceOfType(client, 'd4h');
    cloud.expireSessions();

    const detail = await client.getFeeder(feeder);

    assert.equal(detail.id, FAKE_PETKIT_DEVICE_IDS.d4h);
    assert.equal(
      cloud.seen.filter((request) => request.path === '/latest/user/login')
        .length,
      2,
    );
  });

  it('stops at a refused login', async () => {
    const { cloud, client } = fakeAccount();
    cloud.setRefusingLogin(true);

    await assert.rejects(client.login(), PetKitAuthenticationError);
  });
});
