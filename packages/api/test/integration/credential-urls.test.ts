import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { after, before, describe, it } from 'node:test';
import type { FastifyInstance } from 'fastify';
import sharp from 'sharp';
import type { GetDeviceResponseDTO, ProviderAccountDTO } from 'shared';

import type { IntegrationManager } from '../../src/services/devices/IntegrationManager.ts';
import {
  startMockBroker,
  type MockBroker,
} from '../../src/services/devices/providers/mqtt/test/mockBroker.ts';
import { insertProviderAccount, storedConfig } from '../helpers/fixtures.ts';
import { createTestIntegrationManager } from '../helpers/integrationManager.ts';
import {
  createTestApp,
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../helpers/testDb.ts';

const BROKER_SECRET = 'broker-secret';
const CAMERA_AUTH = 'admin:pw123';

describe('credentials written into a URL', () => {
  let ctx: TestDbContext;
  let app: FastifyInstance;
  let integrationManager: IntegrationManager;
  let broker: MockBroker;
  let camera: Server;
  let cameraOrigin: string;
  let runningCameras: number;
  let switchedOffCameras: number;
  let thinginoCameras: number;

  before(async () => {
    ctx = await createTestDb();
    // Accepts only the broker credentials, so a saved account proves they arrived.
    broker = await startMockBroker({
      answer: (packet) =>
        packet.username === 'hub' &&
        packet.password?.toString() === BROKER_SECRET
          ? 0
          : 4,
    });

    // Answers its snapshot only to `CAMERA_AUTH`, so a registered camera proves it was sent.
    const snapshot = await sharp({
      create: { width: 2, height: 2, channels: 3, background: '#000' },
    })
      .png()
      .toBuffer();
    const expected = `Basic ${Buffer.from(CAMERA_AUTH).toString('base64')}`;
    camera = createServer((request, response) => {
      if (request.headers.authorization !== expected) {
        response.writeHead(401);
        response.end();
        return;
      }
      response.writeHead(200, { 'Content-Type': 'image/png' });
      response.end(snapshot);
    });
    await new Promise<void>((resolve) =>
      camera.listen(0, '127.0.0.1', resolve),
    );
    const address = camera.address();
    if (!address || typeof address === 'string') {
      throw new Error('The camera double has no TCP address');
    }
    cameraOrigin = `127.0.0.1:${address.port}`;

    integrationManager = createTestIntegrationManager(ctx.db);
    app = await createTestApp(ctx, { integrationManager });
    runningCameras = (
      await insertProviderAccount(ctx.db, { provider: 'camera', config: {} })
    ).id;
    await integrationManager.initializeAccount(runningCameras);
    // Never initialized, so it has no account manager, as while it is switched off.
    switchedOffCameras = (
      await insertProviderAccount(ctx.db, {
        provider: 'camera',
        config: {},
        enabled: 0,
      })
    ).id;
    thinginoCameras = (
      await insertProviderAccount(ctx.db, { provider: 'thingino', config: {} })
    ).id;
  });

  after(async () => {
    await integrationManager.shutdown();
    await app.close();
    await broker.close();
    camera.closeAllConnections();
    await new Promise((resolve) => camera.close(resolve));
    await destroyTestDb(ctx);
  });

  const brokerUrl = (userinfo: string) =>
    broker.url.replace('mqtt://', `mqtt://${userinfo}@`);

  const connectBroker = (config: Record<string, unknown>) =>
    app.inject({
      method: 'POST',
      url: '/api/devices/accounts',
      payload: { provider: 'mqtt', name: 'Broker', config },
    });

  const readAccount = async (id: number) =>
    (
      await app.inject({ method: 'GET', url: `/api/devices/accounts/${id}` })
    ).json<ProviderAccountDTO>();

  const registerCamera = (
    accountId: number,
    externalId: string,
    config: Record<string, unknown>,
  ) =>
    app.inject({
      method: 'POST',
      url: '/api/devices',
      payload: {
        provider_account_id: accountId,
        external_id: externalId,
        name: 'Snapshot cam',
        type: 'camera',
        config,
      },
    });

  const readDevice = async (id: number) =>
    (
      await app.inject({ method: 'GET', url: `/api/devices/${id}` })
    ).json<GetDeviceResponseDTO>();

  it('keeps a broker URL’s credentials out of it, as the account username and password', async () => {
    const res = await connectBroker({
      url: brokerUrl(`hub:${BROKER_SECRET}`),
    });

    assert.equal(res.statusCode, 200);
    const account = await readAccount(res.json<ProviderAccountDTO>().id);
    assert.deepEqual(account.config, { url: broker.url, username: 'hub' });
    assert.deepEqual(account.stored_secrets, ['password']);
  });

  it('never returns the broker password', async () => {
    const res = await connectBroker({
      url: brokerUrl(`hub:${BROKER_SECRET}`),
    });
    const read = await app.inject({
      method: 'GET',
      url: `/api/devices/accounts/${res.json<ProviderAccountDTO>().id}`,
    });

    assert.doesNotMatch(res.body + read.body, new RegExp(BROKER_SECRET));
  });

  it('lets a broker URL’s credentials replace the username and password', async () => {
    const res = await connectBroker({
      url: brokerUrl(`hub:${BROKER_SECRET}`),
      username: 'old',
      password: 'old-password',
    });

    assert.equal(res.statusCode, 200);
    const account = await readAccount(res.json<ProviderAccountDTO>().id);
    assert.deepEqual(account.config, { url: broker.url, username: 'hub' });
  });

  it('lets credentials an edit writes into a broker URL replace the stored ones', async () => {
    const stored = await insertProviderAccount(ctx.db, {
      provider: 'mqtt',
      config: { url: broker.url, username: 'old', password: 'old-password' },
    });

    const res = await app.inject({
      method: 'PATCH',
      url: `/api/devices/accounts/${stored.id}`,
      payload: {
        config: { url: brokerUrl(`hub:${BROKER_SECRET}`), password: '' },
      },
    });

    assert.equal(res.statusCode, 200);
    const account = await readAccount(stored.id);
    assert.deepEqual(account.config, { url: broker.url, username: 'hub' });
  });

  it('keeps a snapshot URL’s credentials out of it, and still sends them to the camera', async () => {
    const res = await registerCamera(runningCameras, 'cam-1', {
      snapshotUrl: `http://${CAMERA_AUTH}@${cameraOrigin}/snap.png`,
    });

    assert.equal(res.statusCode, 200);
    const device = await readDevice(res.json<GetDeviceResponseDTO>().id);
    assert.deepEqual(device.config, {
      snapshotUrl: `http://${cameraOrigin}/snap.png`,
    });
    assert.deepEqual(device.stored_secrets, ['snapshotAuth']);
  });

  it('sends the snapshotAuth a config gives over credentials in its URL', async () => {
    const res = await registerCamera(runningCameras, 'cam-2', {
      snapshotUrl: `http://someone:wrong@${cameraOrigin}/snap.png`,
      snapshotAuth: CAMERA_AUTH,
    });

    assert.equal(res.statusCode, 200);
    const device = await readDevice(res.json<GetDeviceResponseDTO>().id);
    assert.deepEqual(device.config, {
      snapshotUrl: `http://${cameraOrigin}/snap.png`,
    });
  });

  it('moves them out while the camera account is switched off', async () => {
    const res = await registerCamera(switchedOffCameras, 'cam-off', {
      snapshotUrl: 'http://admin:pw123@cam.lan/snap.jpg',
    });

    assert.equal(res.statusCode, 200);
    const device = await readDevice(res.json<GetDeviceResponseDTO>().id);
    assert.deepEqual(device.config, { snapshotUrl: 'http://cam.lan/snap.jpg' });
    assert.deepEqual(device.stored_secrets, ['snapshotAuth']);
  });

  it('lets credentials an edit writes into the URL replace the stored snapshotAuth', async () => {
    const created = await registerCamera(switchedOffCameras, 'cam-edit', {
      snapshotUrl: 'http://cam.lan/snap.jpg',
      snapshotAuth: 'old:secret',
    });
    const id = created.json<GetDeviceResponseDTO>().id;

    await app.inject({
      method: 'PATCH',
      url: `/api/devices/${id}`,
      payload: { config: { snapshotUrl: 'http://new:pass@cam.lan/snap.jpg' } },
    });

    assert.deepEqual(await storedConfig(ctx.db, 'device', id), {
      snapshotUrl: 'http://cam.lan/snap.jpg',
      snapshotAuth: 'new:pass',
    });
  });

  it('keeps a % in a URL password as it was typed', async () => {
    const res = await registerCamera(switchedOffCameras, 'cam-percent', {
      snapshotUrl: 'http://admin:50%off@x@cam.lan/snap.jpg',
    });

    assert.equal(res.statusCode, 200);
    const stored = await storedConfig(
      ctx.db,
      'device',
      res.json<GetDeviceResponseDTO>().id,
    );
    assert.equal(stored.snapshotAuth, 'admin:50%off@x');
  });

  it('answers 404 for a camera on an account that does not exist', async () => {
    const res = await registerCamera(999_999, 'ghost-cam', {
      snapshotUrl: 'http://cam.lan/snap.jpg',
    });

    assert.equal(res.statusCode, 404);
  });

  it('refuses credentials in a Thingino camera address', async () => {
    const res = await registerCamera(thinginoCameras, 'thingino-cam', {
      origin: 'http://root:pw@cam.lan',
      token: 'api-token',
    });

    assert.equal(res.statusCode, 400);
    assert.match(res.body, /must not include a username or password/);
  });

  it('refuses credentials in an inference service address', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/devices/accounts',
      payload: {
        provider: 'inference',
        name: 'Recognition',
        config: { api_key: 'key', base_url: 'https://user:pw@ai.example' },
      },
    });

    assert.equal(res.statusCode, 400);
    assert.match(res.body, /must not include a username or password/);
  });
});
