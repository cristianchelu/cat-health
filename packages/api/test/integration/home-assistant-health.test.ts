import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import sharp from 'sharp';

import { CameraPreviewService } from '../../src/services/devices/cameraPreview/CameraPreviewService.ts';
import { EventBus } from '../../src/services/devices/EventBus.ts';
import type { IntegrationManager } from '../../src/services/devices/IntegrationManager.ts';
import {
  startMockBroker,
  type MockBroker,
  type MockBrokerOptions,
  type ReceivedPublish,
} from '../../src/services/devices/providers/mqtt/test/mockBroker.ts';
import {
  insertDevice,
  insertPet,
  insertProviderAccount,
} from '../helpers/fixtures.ts';
import { createTestIntegrationManager } from '../helpers/integrationManager.ts';
import {
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../helpers/testDb.ts';

const PREFIX = 'hahealth';

async function waitFor(condition: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 250 && !condition(); i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.ok(condition(), `${what} did not happen in time`);
}

describe('Home Assistant account health', () => {
  let ctx: TestDbContext;
  let broker: MockBroker;
  let integrationManager: IntegrationManager;
  let eventBus: EventBus;

  const useBroker = async (options: MockBrokerOptions) => {
    broker = await startMockBroker(options);
  };

  const on = (topic: string): ReceivedPublish[] =>
    broker.received.filter((message) => message.topic === topic);

  const insertBroker = () =>
    insertProviderAccount(ctx.db, {
      provider: 'mqtt',
      name: 'Home broker',
      config: { url: broker.url, topic_prefix: PREFIX, client_id: PREFIX },
    });

  /** A broker account that has connected and said so. */
  const startBroker = async (): Promise<number> => {
    const account = await insertBroker();
    await integrationManager.initializeAccount(account.id);
    await waitFor(
      () => on(`${PREFIX}/hub/connections/${PREFIX}/availability`).length > 0,
      'the broker connection',
    );
    return account.id;
  };

  const insertHomeAssistant = async (brokerId: number): Promise<number> =>
    (
      await insertProviderAccount(ctx.db, {
        provider: 'home_assistant',
        name: 'Home Assistant',
        config: { via: { kind: 'mqtt', account_id: brokerId } },
      })
    ).id;

  const startHomeAssistant = async (brokerId: number): Promise<number> => {
    const id = await insertHomeAssistant(brokerId);
    await integrationManager.initializeAccount(id);
    return id;
  };

  const healthOf = (accountId: number) =>
    integrationManager.getAccountHealth(accountId);

  beforeEach(async () => {
    ctx = await createTestDb();
    eventBus = new EventBus();
    integrationManager = createTestIntegrationManager(ctx.db, { eventBus });
  });

  afterEach(async () => {
    mock.restoreAll();
    await integrationManager.shutdown();
    await broker.close();
    await destroyTestDb(ctx);
  });

  describe('broker', () => {
    beforeEach(async () => {
      await useBroker({ answer: () => 0 });
    });

    it('is ok once its first pass is published', async () => {
      const account = await startHomeAssistant(await startBroker());

      assert.equal(healthOf(account)?.state, 'ok');
    });

    it('is unavailable, with the reason, while its broker is not running', async () => {
      const idle = await insertBroker();

      const account = await startHomeAssistant(idle.id);

      assert.equal(healthOf(account)?.state, 'unavailable');
      assert.equal(healthOf(account)?.reason, 'Home broker is not running');
    });

    it('fails for good when the account it names carries no messages', async () => {
      const cameras = await insertProviderAccount(ctx.db, {
        provider: 'camera',
        name: 'Cameras',
      });
      await integrationManager.initializeAccount(cameras.id);

      const account = await startHomeAssistant(cameras.id);

      assert.equal(healthOf(account)?.state, 'failed');
      assert.equal(healthOf(account)?.reason, 'Cameras cannot carry messages');
    });

    it('goes unavailable once its broker drops, at the next change', async () => {
      await insertPet(ctx.db, { name: 'Luna' });
      const account = await startHomeAssistant(await startBroker());

      await broker.close();
      eventBus.publish('record.changed', { petIds: [] });

      await waitFor(
        () => healthOf(account)?.state === 'unavailable',
        'the account going unavailable',
      );
    });
  });

  describe('refusing broker', () => {
    beforeEach(async () => {
      // CONNACK 5: not authorized.
      await useBroker({ answer: () => 5 });
    });

    it('is unavailable while its broker refuses the connection', async () => {
      const refusing = await insertBroker();
      await integrationManager.initializeAccount(refusing.id);

      const account = await startHomeAssistant(refusing.id);

      assert.equal(healthOf(account)?.state, 'unavailable');
    });
  });

  describe('silent broker', () => {
    beforeEach(async () => {
      await useBroker({ answer: () => 0, acknowledge: false });
    });

    it(
      'gives up on a start its broker never acknowledges',
      {
        todo: 'a QoS 1 publish the broker never acknowledges holds the start, and any stop queued behind it, until the broker connection closes',
      },
      async () => {
        const account = await insertHomeAssistant(await startBroker());

        const started = integrationManager.initializeAccount(account);
        const settled = await Promise.race([
          started.then(() => true),
          new Promise<false>((resolve) => setTimeout(resolve, 2_000, false)),
        ]);

        assert.equal(settled, true);
      },
    );
  });

  describe('camera pictures', () => {
    let jpeg: Buffer;
    let cameraAccountId: number;

    beforeEach(async () => {
      await useBroker({ answer: () => 0 });
      jpeg = await sharp({
        create: { width: 32, height: 24, channels: 3, background: '#208040' },
      })
        .jpeg()
        .toBuffer();
      integrationManager.bindPreviewCache(
        new CameraPreviewService(ctx.db, integrationManager),
      );
      cameraAccountId = (
        await insertProviderAccount(ctx.db, {
          provider: 'camera',
          name: 'Cameras',
        })
      ).id;
      await integrationManager.initializeAccount(cameraAccountId);
    });

    const insertCamera = (external_id: string, host: string) =>
      insertDevice(ctx.db, {
        provider_account_id: cameraAccountId,
        name: external_id,
        type: 'camera',
        external_id,
        config: { snapshotUrl: `http://${host}/snap.jpg` },
      });

    /** Fetch answers for the cameras: a frame from `good`, a failure from every other host. */
    const camerasAnswering = (good: string) => {
      mock.method(globalThis, 'fetch', async (input: RequestInfo | URL) => {
        if (new URL(String(input)).hostname !== good) {
          throw new TypeError('fetch failed');
        }
        return new Response(new Uint8Array(jpeg), {
          status: 200,
          headers: { 'content-type': 'image/jpeg' },
        });
      });
    };

    it('publishes the picture a camera answers', async () => {
      camerasAnswering('192.0.2.31');
      const camera = await insertCamera('working', '192.0.2.31');

      await startHomeAssistant(await startBroker());

      const pictures = on(`${PREFIX}/hub/devices/${camera.id}/camera`);
      assert.equal(pictures.length, 1);
      assert.ok(pictures[0].payload.length > 0);
    });

    it('publishes the other cameras while one fails', async () => {
      camerasAnswering('192.0.2.31');
      const working = await insertCamera('working', '192.0.2.31');
      const broken = await insertCamera('broken', '192.0.2.32');

      const account = await startHomeAssistant(await startBroker());

      assert.equal(healthOf(account)?.state, 'ok');
      assert.equal(on(`${PREFIX}/hub/devices/${working.id}/camera`).length, 1);
      assert.equal(on(`${PREFIX}/hub/devices/${broken.id}/camera`).length, 0);
    });
  });
});
