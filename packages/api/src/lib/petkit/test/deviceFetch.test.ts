import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, describe, it, mock } from 'node:test';

import { PetKitClient } from '../client/PetKitClient.ts';
import { PETKIT_API_PATHS } from '../const/endpoints.ts';
import { ResponseShapeError, type SkippedItem } from '../../responseShape.ts';
import type { PetKitCloudDevice } from '../types/device.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));

function loadFixture(name: string): unknown {
  return JSON.parse(readFileSync(join(__dirname, 'fixtures', name), 'utf8'));
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const feederDevice: PetKitCloudDevice = {
  createdAt: 1700000000,
  deviceId: 70009001,
  deviceName: 'yumshare',
  deviceType: 'd4h',
  groupId: 1,
  type: 8,
  typeCode: 0,
  uniqueId: 'd4h-70009001',
};

const litterDevice: PetKitCloudDevice = {
  createdAt: 1700000000,
  deviceId: 501,
  deviceName: 'litter t5',
  deviceType: 't5',
  groupId: 1,
  type: 7,
  typeCode: 0,
  uniqueId: 't5-501',
};

function createAuthenticatedClient(
  fetchImpl: typeof fetch,
  onItemSkipped?: (skipped: SkippedItem) => void,
): PetKitClient {
  return new PetKitClient({
    onItemSkipped,
    username: 'cat@example.com',
    password: 'secret',
    region: 'de',
    apiBaseUrl: 'https://api.eu-pet.com/latest/',
    fetchImpl,
    session: {
      id: 'session-token-abc',
      userId: 'user-42',
      expiresIn: 86_400,
      region: 'de',
      createdAt: new Date().toISOString(),
    },
  });
}

describe('PetKitClient device model fetches', () => {
  after(() => {
    mock.restoreAll();
  });

  it("reads a feeder's power, hoppers and desiccant from its detail", async () => {
    const asked: URL[] = [];
    const client = createAuthenticatedClient(
      mock.fn(async (input: string | URL | Request) => {
        asked.push(new URL(String(input)));
        return jsonResponse({ result: loadFixture('feeder-detail.json') });
      }),
    );

    const { state } = await client.getFeeder(feederDevice);

    assert.deepEqual(
      asked.map((url) => [
        url.pathname.endsWith('/d4h/device_detail'),
        url.searchParams.get('id'),
      ]),
      [[true, String(feederDevice.deviceId)]],
    );
    assert.deepEqual(
      [
        state.pim,
        state.batteryPower,
        state.food1,
        state.food2,
        state.desiccantLeftDays,
      ],
      [2, 4, 2, 1, 18],
    );
  });

  it('reads eating windows and dispenses from the feeder records', async () => {
    const fetchImpl = mock.fn(async (input: string | URL | Request) => {
      const url = String(input);
      assert.match(url, /d4h\/getDeviceRecord/);
      return jsonResponse({ result: loadFixture('feeder-eat-records.json') });
    });
    const client = createAuthenticatedClient(fetchImpl);

    const records = await client.getFeederRecords(feederDevice, '20260720');

    assert.deepEqual(
      records.eatRecords.map((record) => [record.petId, record.duration]),
      [['88', 120]],
    );
    assert.deepEqual(
      records.dispenseRecords.map((record) => [
        record.dispensedAmount,
        record.outcome,
      ]),
      [[9, 'dispensed']],
    );
  });

  /** A cloud answering the litter box fixtures by route, and the URLs it was asked. */
  const litterCloud = (asked: URL[] = []) =>
    mock.fn(async (input: string | URL | Request) => {
      const url = String(input);
      asked.push(new URL(url));
      if (url.includes('device_detail')) {
        return jsonResponse({ result: loadFixture('litter-detail.json') });
      }
      if (url.includes('getDeviceRecordRelease')) {
        return jsonResponse({
          result: loadFixture('litter-visit-records.json'),
        });
      }
      if (url.includes('getPetOutGraph')) {
        return jsonResponse({ result: loadFixture('pet-out-graph.json') });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

  it("reads a litter box's power, litter and bin from its detail", async () => {
    const client = createAuthenticatedClient(litterCloud());

    const { state } = await client.getLitter(litterDevice);

    assert.deepEqual(
      [state.pim, state.sandLack, state.boxFull, state.boxState],
      [1, true, false, 1],
    );
  });

  it("reads a litter box's visit records", async () => {
    const client = createAuthenticatedClient(litterCloud());

    const visits = await client.getLitterVisitRecords(litterDevice);

    assert.equal(visits[0]?.content?.timeIn, 1721459905);
  });

  it("reads a litter box's pet-out graph", async () => {
    const client = createAuthenticatedClient(litterCloud());

    const graph = await client.getLitterPetOutGraph(litterDevice);

    assert.equal(graph[0]?.petName, 'Mochi');
  });

  it('names the litter box, and its type, in its record requests', async () => {
    const asked: URL[] = [];
    const client = createAuthenticatedClient(litterCloud(asked));

    await client.getLitterVisitRecords(litterDevice);
    await client.getLitterPetOutGraph(litterDevice);

    assert.deepEqual(
      asked.map((url) => [
        url.pathname.split('/').slice(-2).join('/'),
        url.searchParams.get('deviceId'),
        url.searchParams.get('type'),
      ]),
      [
        ['t5/getDeviceRecordRelease', String(litterDevice.deviceId), '0'],
        ['t5/getPetOutGraph', String(litterDevice.deviceId), null],
      ],
    );
  });
});

describe('PetKitClient reply checks', () => {
  /** A cloud answering every request with `result`. */
  const answering = (result: unknown) =>
    mock.fn(async () => jsonResponse({ result }));

  it('reads a litter box detail whose unread fields changed type', async () => {
    const client = createAuthenticatedClient(
      answering({ id: '501', sn: 2025, state: { battery: 4 } }),
    );

    const litter = await client.getLitter(litterDevice);

    assert.equal(litter.state.battery, 4);
  });

  it('refuses a visit list that is neither a list nor wrapped in one', async () => {
    const client = createAuthenticatedClient(answering('maintenance'));

    await assert.rejects(
      client.getLitterVisitRecords(litterDevice),
      ResponseShapeError,
    );
  });

  it('keeps the other visits when one record is malformed, and reports it', async () => {
    const skipped: SkippedItem[] = [];
    const client = createAuthenticatedClient(
      answering([
        { eventId: 'v1', content: { timeIn: 1, timeOut: 2 } },
        { eventId: 'v2', content: { timeIn: 'soon', timeOut: 4 } },
        { eventId: 'v3', content: { timeIn: 5, timeOut: 6 } },
      ]),
      (item) => skipped.push(item),
    );

    const visits = await client.getLitterVisitRecords(litterDevice);

    assert.deepEqual(
      visits.map((visit) => visit.eventId),
      ['v1', 'v3'],
    );
    assert.deepEqual(
      skipped.map((item) => item.path),
      ['/1/content/timeIn'],
    );
  });

  it('keeps the other dispenses when one feed record is malformed', async () => {
    const client = createAuthenticatedClient(
      answering({
        feed: [
          {
            day: 20260720,
            items: [
              {
                eventId: 'f1',
                amount: 10,
                completedAt: 1,
                state: { realAmount: 9, result: 0 },
              },
              { eventId: 'f2', amount: 'ten', completedAt: 2 },
            ],
          },
        ],
      }),
    );

    const records = await client.getFeederRecords(feederDevice);

    assert.deepEqual(
      records.dispenseRecords.map((record) => record.eventId),
      ['f1'],
    );
  });

  it('reads a record carrying fields and codes nothing here knows', async () => {
    const client = createAuthenticatedClient(
      answering({
        list: [
          {
            eventId: 'g1',
            enumEventType: 'something_new',
            newField: { nested: true },
            content: { timeIn: 1, timeOut: 2, mood: 'curious' },
          },
        ],
      }),
    );

    const graph = await client.getLitterPetOutGraph(litterDevice);

    assert.deepEqual(
      graph.map((entry) => entry.eventId),
      ['g1'],
    );
  });
});

describe('PetKitClient roster', () => {
  const FAMILY = {
    groupId: 1001,
    deviceList: [],
    petList: [],
  };
  const FOUNTAIN = { type: 'w5', id: 70008001 };

  /** A cloud serving the family list, and the roster as `roster` answers it. */
  const cloudWithRoster = (roster: (path: string) => Response): typeof fetch =>
    mock.fn(async (input: string | URL | Request) => {
      const { pathname } = new URL(String(input));
      if (pathname.endsWith(PETKIT_API_PATHS.familyList)) {
        return jsonResponse({ result: [FAMILY] });
      }
      return roster(pathname);
    });

  it('reads the legacy roster when the v2 one is not served', async () => {
    const client = createAuthenticatedClient(
      cloudWithRoster((path) =>
        path.endsWith(PETKIT_API_PATHS.deviceRosterLegacy)
          ? jsonResponse({ result: { devices: [FOUNTAIN] } })
          : new Response('', { status: 404 }),
      ),
    );

    await client.getAccountData();

    assert.deepEqual(
      client.listDevices().map((device) => device.deviceId),
      [FOUNTAIN.id],
    );
  });

  it('reads the family alone when neither roster is served', async () => {
    const client = createAuthenticatedClient(
      cloudWithRoster(() =>
        jsonResponse({ error: { code: 99, msg: 'not supported' } }),
      ),
    );

    const accounts = await client.getAccountData();

    assert.deepEqual(
      accounts.map((account) => account.groupId),
      [FAMILY.groupId],
    );
  });

  it('refuses a roster reply that is not the shape it reads', async () => {
    const client = createAuthenticatedClient(
      cloudWithRoster(() => jsonResponse({ result: { devices: 'many' } })),
    );

    await assert.rejects(client.getAccountData(), ResponseShapeError);
  });
});

describe('PetKitClient feed record routes', () => {
  const feederOf = (deviceType: string): PetKitCloudDevice => ({
    ...feederDevice,
    deviceType,
    uniqueId: `${deviceType}-${feederDevice.deviceId}`,
  });

  /** Answers the captured feeder records and keeps the one URL asked for. */
  const recordingCloud = (asked: URL[]): typeof fetch =>
    mock.fn(async (input: string | URL | Request) => {
      asked.push(new URL(String(input)));
      return jsonResponse({ result: loadFixture('feeder-eat-records.json') });
    });

  for (const [deviceType, route] of [
    ['d4h', 'd4h/getDeviceRecord'],
    ['d4', 'd4/dailyFeeds'],
    ['feeder', 'feeder/dailyfeeds'],
    ['feedermini', 'feedermini/dailyfeeds'],
  ]) {
    it(`reads a ${deviceType}'s dispenses from ${route}`, async () => {
      const asked: URL[] = [];
      const client = createAuthenticatedClient(recordingCloud(asked));

      const records = await client.getFeederRecords(
        feederOf(deviceType),
        '20260720',
      );

      const [url] = asked;
      assert.ok(url);
      assert.deepEqual(
        [
          url.pathname.endsWith(`/${route}`),
          url.searchParams.get('days'),
          url.searchParams.get('deviceId'),
        ],
        [true, '20260720', String(feederDevice.deviceId)],
      );
      assert.deepEqual(
        records.dispenseRecords.map((record) => record.dispensedAmount),
        [9],
      );
    });
  }
});
