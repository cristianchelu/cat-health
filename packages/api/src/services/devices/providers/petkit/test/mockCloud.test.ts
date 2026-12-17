import assert from 'node:assert/strict';
import { afterEach, describe, it, mock } from 'node:test';

import { PetKitClient } from '../../../../../lib/petkit/client/PetKitClient.ts';
import type { PetKitCloudDevice } from '../../../../../lib/petkit/types/device.ts';
import type { SkippedItem } from '../../../../../lib/responseShape.ts';
import { MOCK_PETKIT_DEVICE_IDS, createPetKitMockCloud } from './mockCloud.ts';

const PASSPORT = 'http://petkit.mock/';

/** Noon today, so the replayed records and the client's "today" share a day. */
const NOON = new Date().setHours(12, 0, 0, 0);

function mockAccount() {
  const cloud = createPetKitMockCloud({ now: () => NOON });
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
  assert.ok(device, `no mock ${type}`);
  return device;
}

describe('every PetKit capture still passes the real readers', () => {
  afterEach(() => mock.restoreAll());

  it("reads each litter box's and feeder's detail", async () => {
    const { client } = mockAccount();
    await client.getAccountData();
    const devices = client.listDevices();
    const of = (type: string): PetKitCloudDevice => {
      const device = devices.find((candidate) => candidate.deviceType === type);
      assert.ok(device);
      return device;
    };

    await assert.doesNotReject(
      Promise.all([
        client.getLitter(of('t5')),
        client.getLitter(of('t6')),
        client.getFeeder(of('d4h')),
        client.getFeeder(of('d4sh')),
        client.getFeeder(of('d4s')),
      ]),
    );
  });

  it("reads a feeder's records for today, a scripted dispense included", async () => {
    const { cloud, client, skipped } = mockAccount();
    const feeder = await deviceOfType(client, 'd4h');
    cloud.feed({ id: MOCK_PETKIT_DEVICE_IDS.d4h, amount: 20 });

    const records = await client.getFeederRecords(feeder);

    assert.deepEqual(
      [
        skipped,
        records.dispenseRecords.some((record) => record.dispensedAmount === 20),
      ],
      [[], true],
    );
  });

  it("reads a litter box's visits and pet-out graph, a scripted visit included", async () => {
    const { cloud, client, skipped } = mockAccount();
    const litter = await deviceOfType(client, 't6');
    cloud.visit({ id: MOCK_PETKIT_DEVICE_IDS.t6, weight: 4321 });

    const [visits, graph] = await Promise.all([
      client.getLitterVisitRecords(litter),
      client.getLitterPetOutGraph(litter),
    ]);

    const scripted = (
      records: { content: { petWeight: number | null } | null }[],
    ) => records.some((record) => record.content?.petWeight === 4321);
    assert.deepEqual(
      [skipped, scripted(visits), scripted(graph)],
      [[], true, true],
    );
  });
});
