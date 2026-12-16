import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';

import { testAccountDeps } from '../../../../../../test/helpers/accountDeps.ts';
import {
  insertDevice,
  insertProviderAccount,
} from '../../../../../../test/helpers/fixtures.ts';
import {
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../../../../../../test/helpers/testDb.ts';
import { PetKitClient } from '../../../../../lib/petkit/client/PetKitClient.ts';
import { IotMqttListener } from '../../../../../lib/petkit/mqtt/iotMqttListener.ts';
import { FakeMqttBroker } from '../../../../../lib/petkit/test/FakeMqttBroker.ts';
import { ResponseShapeError } from '../../../../../lib/responseShape.ts';
import type { AccountDeps, Device, ProviderAccount } from '../../../types.ts';
import { PetKitAccountManager } from '../PetKitAccountManager.ts';
import { PETKIT_STATE_POLL_INTERVAL_NO_MQTT_MS } from '../constants.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
const fixtureDir = join(__dirname, '../../../../../lib/petkit/test/fixtures');

function loadFixture(name: string): unknown {
  return JSON.parse(readFileSync(join(fixtureDir, name), 'utf8'));
}

async function until(what: string, done: () => boolean): Promise<void> {
  for (let turn = 0; turn < 500 && !done(); turn++) await nextTurn();
  assert.ok(done(), `timed out waiting for ${what}`);
}

function json(result: unknown): Response {
  return new Response(JSON.stringify({ result }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

/** The T5 the family fixture lists, with a cat inside since `petInTime`. */
function occupiedLitterDetail(petInTime: number) {
  return {
    id: 501,
    name: 'Litter T5',
    sn: '2025T50001',
    hardware: 1,
    firmware: '120',
    state: {
      petInTime,
      cameraStatus: 1,
      battery: 4,
      workState: { petInTime, workMode: 1, workProcess: 0 },
    },
  };
}

/**
 * The PetKit cloud at the fetch boundary, answering from the captured
 * fixtures: one T5 litter box in one family. Each field is what the next
 * request for it answers, so a test can change the cloud between polls.
 */
class FakePetKitCloud {
  familyList: unknown = readResult(loadFixture('family-list-response.json'));
  litterDetail: unknown = loadFixture('litter-detail.json');
  visits: unknown = [];
  graph: unknown = [];
  iotConfig: unknown = null;
  /** Holds every litter detail request until it settles. */
  hold: Promise<void> | null = null;
  litterDetailRequests = 0;
  /** Set, the cloud refuses every request as unauthorised. */
  refusing = false;

  readonly fetch: typeof fetch = async (input) => {
    if (this.refusing) return new Response('', { status: 401 });
    const url = String(input);
    if (url.includes('group/family/list')) return json(this.familyList);
    if (url.includes('discovery/device_roster')) return json({ devices: [] });
    if (url.includes('device/getPetkitDevices')) return json([]);
    if (url.includes('user/iotDeviceInfo') && this.iotConfig != null) {
      return json(this.iotConfig);
    }
    if (url.includes('t5/device_detail')) {
      this.litterDetailRequests += 1;
      await this.hold;
      return json(this.litterDetail);
    }
    if (url.includes('t5/getDeviceRecordRelease')) return json(this.visits);
    if (url.includes('t5/getPetOutGraph')) return json(this.graph);
    return new Response('', { status: 404 });
  };

  client(): PetKitClient {
    return new PetKitClient({
      username: 'cat@example.com',
      password: 'secret',
      region: 'de',
      apiBaseUrl: 'https://api.eu-pet.com/latest/',
      fetchImpl: this.fetch,
      session: {
        id: 'session-token',
        userId: 'user-1',
        expiresIn: 86_400,
        region: 'de',
        createdAt: new Date().toISOString(),
      },
    });
  }
}

/** The `result` of a captured `{ result }` envelope. */
function readResult(envelope: unknown): unknown {
  assert.ok(
    typeof envelope === 'object' && envelope !== null && 'result' in envelope,
  );
  return envelope.result;
}

describe('PetKitAccountManager', () => {
  let ctx: TestDbContext;
  let deps: AccountDeps;
  let account: ProviderAccount;
  let litterBox: Device;
  let cloud: FakePetKitCloud;
  let healthFailures: unknown[];
  const managers: PetKitAccountManager[] = [];

  beforeEach(async () => {
    ctx = await createTestDb();
    healthFailures = [];
    deps = testAccountDeps(ctx, {
      health: { fail: (error) => healthFailures.push(error) },
      logger: { ...console, log: () => {}, warn: () => {}, error: () => {} },
    });
    account = await insertProviderAccount(ctx.db, {
      provider: 'petkit',
      name: 'Home',
      config: { username: 'cat@example.com', password: 'secret' },
    });
    litterBox = await insertDevice(ctx.db, {
      provider_account_id: account.id,
      external_id: '501',
      name: 'Litter T5',
      type: 'litterbox',
      config: { device_type: 't5', type: 7, type_code: 0, group_id: 1001 },
    });
    cloud = new FakePetKitCloud();
  });

  afterEach(async () => {
    for (const manager of managers.splice(0)) await manager.shutdown();
    mock.timers.reset();
    await destroyTestDb(ctx);
  });

  const start = (
    options: ConstructorParameters<typeof PetKitAccountManager>[2] = {},
  ) => {
    const manager = new PetKitAccountManager(account, deps, {
      client: cloud.client(),
      ...options,
    });
    managers.push(manager);
    return manager;
  };

  const storedVisits = () =>
    ctx.db
      .selectFrom('event')
      .select('id')
      .where('device_id', '=', litterBox.id)
      .where('type', '=', 'litterbox_use')
      .execute();

  it('discovers the full account roster with per-model supported flags', async () => {
    cloud.familyList = [
      {
        groupId: 1001,
        deviceList: [
          { deviceId: 501, deviceType: 't5', deviceName: 'Litter T5' },
          { deviceId: 502, deviceType: 'w5', deviceName: 'Eversweet 3 Pro' },
          { deviceId: 503, deviceType: 'x9', deviceName: 'Mystery' },
        ],
      },
    ];

    const discovered = await start().discoverDevices();

    assert.deepEqual(
      discovered.map((d) => [d.externalId, d.type, d.supported]),
      [
        ['501', 'litterbox', true],
        ['502', 'water_fountain', false],
        ['503', undefined, false],
      ],
    );
  });

  it('lists remote pets from account data', async () => {
    const pets = await start().listRemotePets();

    assert.deepEqual(pets, [{ external_id: '88', name: 'Mochi' }]);
  });

  it('publishes activity.start when a poll finds the litter box occupied', async () => {
    const started: number[] = [];
    deps.eventBus.subscribe(
      'device.activity.start',
      (event: { deviceId: number }) => {
        started.push(event.deviceId);
      },
    );
    mock.timers.enable({ apis: ['setInterval'] });
    await start().initialize();

    cloud.litterDetail = occupiedLitterDetail(1_718_870_399_000);
    mock.timers.tick(PETKIT_STATE_POLL_INTERVAL_NO_MQTT_MS);
    await until('the second poll', () => started.length > 0);

    assert.deepEqual(started, [litterBox.id]);
  });

  it('does not throw from onDeviceRegistered when the cloud refuses it', async () => {
    const manager = start();
    cloud.refusing = true;

    await assert.doesNotReject(manager.onDeviceRegistered(litterBox));
  });

  it('runs a poll requested while another is in flight once it ends', async () => {
    mock.timers.enable({ apis: ['setInterval'] });
    await start().initialize();
    let release: () => void = () => {};
    cloud.hold = new Promise<void>((resolve) => {
      release = resolve;
    });

    mock.timers.tick(PETKIT_STATE_POLL_INTERVAL_NO_MQTT_MS);
    await until('the held poll', () => cloud.litterDetailRequests === 2);
    mock.timers.tick(PETKIT_STATE_POLL_INTERVAL_NO_MQTT_MS);
    cloud.hold = null;
    release();

    await until('the queued poll', () => cloud.litterDetailRequests === 3);
  });

  /** Starts the manager on a live MQTT connection, past its first poll. */
  async function startConnected() {
    const broker = new FakeMqttBroker();
    cloud.iotConfig = loadFixture('iot-device-info.json');
    mock.timers.enable({ apis: ['setInterval'] });
    await start({
      createMqttListener: (options) =>
        new IotMqttListener({
          ...options,
          createClient: broker.createClientFactory(),
        }),
    }).initialize();
    // Let the fake broker's connect and SUBACK land.
    await until('the MQTT connection', () => broker.getConnectedClients() > 0);
    for (let turn = 0; turn < 20; turn++) await nextTurn();
    return { broker, afterStart: cloud.litterDetailRequests };
  }

  it('skips the no-MQTT poll while the MQTT connection is up', async () => {
    const { afterStart } = await startConnected();

    mock.timers.tick(PETKIT_STATE_POLL_INTERVAL_NO_MQTT_MS);
    for (let turn = 0; turn < 20; turn++) await nextTurn();

    assert.equal(cloud.litterDetailRequests, afterStart);
  });

  it('polls at the no-MQTT interval once the connection drops', async () => {
    const { broker, afterStart } = await startConnected();

    broker.dropConnections();
    for (let turn = 0; turn < 20; turn++) await nextTurn();
    mock.timers.tick(PETKIT_STATE_POLL_INTERVAL_NO_MQTT_MS);

    await until(
      'a poll after the drop',
      () => cloud.litterDetailRequests > afterStart,
    );
  });

  it('reports the account when a reply no longer has the shape it reads', async () => {
    cloud.litterDetail = { id: 501, sn: 2025, hardware: 1 };

    await start().initialize();

    assert.equal(healthFailures.length, 1);
    assert.ok(healthFailures[0] instanceof ResponseShapeError);
  });

  it('stores the other visits when one record in the list is malformed', async () => {
    cloud.visits = [
      { eventId: 'v1', deviceId: 501, content: { timeIn: 100, timeOut: 160 } },
      {
        eventId: 'v2',
        deviceId: 501,
        content: { timeIn: 500, timeOut: '560' },
      },
      { eventId: 'v3', deviceId: 501, content: { timeIn: 900, timeOut: 960 } },
    ];

    await start().initialize();

    assert.equal((await storedVisits()).length, 2);
    assert.deepEqual(healthFailures, []);
  });
});
