import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { after, before, describe, it } from 'node:test';
import type { FastifyInstance } from 'fastify';

import { insertDevice, insertProviderAccount } from '../helpers/fixtures.ts';
import { createTestIntegrationManager } from '../helpers/integrationManager.ts';
import {
  createTestApp,
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../helpers/testDb.ts';

describe('camera snapshot fetch', () => {
  let ctx: TestDbContext;
  let app: FastifyInstance;
  let camera: Server;
  let cameraUrl: string;
  let cameraId: number;

  before(async () => {
    ctx = await createTestDb();

    // A camera that answers a snapshot with a body that never ends.
    camera = createServer((_request, response) => {
      response.writeHead(200, { 'Content-Type': 'image/jpeg' });
      const chunk = Buffer.alloc(1024 * 1024);
      const pump = () => {
        while (response.write(chunk));
      };
      response.on('drain', pump);
      pump();
    });
    await new Promise<void>((resolve) =>
      camera.listen(0, '127.0.0.1', resolve),
    );
    const address = camera.address();
    if (!address || typeof address === 'string') {
      throw new Error('The camera double has no TCP address');
    }
    cameraUrl = `http://127.0.0.1:${address.port}/snapshot.jpg`;

    const integrationManager = createTestIntegrationManager(ctx.db);
    app = await createTestApp(ctx, { integrationManager });
    const account = await insertProviderAccount(ctx.db, {
      provider: 'camera',
      name: 'Cameras',
      config: {},
    });
    const device = await insertDevice(ctx.db, {
      provider_account_id: account.id,
      name: 'Hall cam',
      type: 'camera',
      external_id: 'cam-1',
      config: { snapshotUrl: cameraUrl },
    });
    cameraId = device.id;
    await integrationManager.initializeAccount(account.id);
  });

  after(async () => {
    await app.close();
    camera.closeAllConnections();
    await new Promise((resolve) => camera.close(resolve));
    await destroyTestDb(ctx);
  });

  it(
    'refuses a snapshot larger than a camera frame can be',
    { timeout: 20_000 },
    async () => {
      const response = await app.inject({
        method: 'GET',
        url: `/api/devices/${cameraId}/snapshot`,
      });
      assert.equal(response.statusCode, 502);
    },
  );
});
