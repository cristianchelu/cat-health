import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { after, before, describe, it } from 'node:test';
import type { FastifyInstance } from 'fastify';

import type { IntegrationManager } from '../../src/services/devices/IntegrationManager.ts';
import { insertDevice, insertProviderAccount } from '../helpers/fixtures.ts';
import { createTestIntegrationManager } from '../helpers/integrationManager.ts';
import {
  createTestApp,
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../helpers/testDb.ts';

const METADATA_URL = 'http://169.254.169.254/latest/meta-data/';

describe('camera URL targets', () => {
  let ctx: TestDbContext;
  let app: FastifyInstance;
  let accountId: number;
  let integrationManager: IntegrationManager;
  let redirector: Server;
  let redirectorUrl: string;

  before(async () => {
    ctx = await createTestDb();

    // A camera that sends its snapshot request on to the metadata service.
    redirector = createServer((_request, response) => {
      response.writeHead(302, { Location: METADATA_URL });
      response.end();
    });
    await new Promise<void>((resolve) =>
      redirector.listen(0, '127.0.0.1', resolve),
    );
    const address = redirector.address();
    if (!address || typeof address === 'string') {
      throw new Error('The camera double has no TCP address');
    }
    redirectorUrl = `http://127.0.0.1:${address.port}/snapshot.jpg`;

    integrationManager = createTestIntegrationManager(ctx.db);
    app = await createTestApp(ctx, { integrationManager });
    const account = await insertProviderAccount(ctx.db, {
      provider: 'camera',
      name: 'Cameras',
      config: {},
    });
    accountId = account.id;
    await integrationManager.initializeAccount(account.id);
  });

  after(async () => {
    await app.close();
    redirector.closeAllConnections();
    await new Promise((resolve) => redirector.close(resolve));
    await destroyTestDb(ctx);
  });

  const snapshotOf = async (snapshotUrl: string, externalId: string) => {
    const device = await insertDevice(ctx.db, {
      provider_account_id: accountId,
      name: externalId,
      type: 'camera',
      external_id: externalId,
      config: { snapshotUrl },
    });
    return app.inject({
      method: 'GET',
      url: `/api/devices/${device.id}/snapshot`,
    });
  };

  it(
    'refuses a snapshot from a link-local address',
    { timeout: 20_000 },
    async () => {
      const res = await snapshotOf(METADATA_URL, 'metadata');
      assert.equal(res.statusCode, 400);
    },
  );

  it(
    'refuses a snapshot from an IPv6 link-local address',
    { timeout: 20_000 },
    async () => {
      const res = await snapshotOf('http://[fe80::1]/snap.jpg', 'link-local-6');
      assert.equal(res.statusCode, 400);
    },
  );

  it(
    'refuses a redirect to a link-local address',
    { timeout: 20_000 },
    async () => {
      const res = await snapshotOf(redirectorUrl, 'redirecting');
      assert.equal(res.statusCode, 400);
    },
  );

  it('refuses to register a camera on a scheme other than http(s)', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/devices',
      payload: {
        provider_account_id: accountId,
        external_id: 'ftp-cam',
        name: 'FTP cam',
        type: 'camera',
        config: { snapshotUrl: 'ftp://cam.lan/snap.jpg' },
      },
    });
    assert.equal(res.statusCode, 400);
    assert.match(res.json<{ message: string }>().message, /http or https/);
  });

  it(
    'refuses to register a Thingino camera on a link-local origin',
    { timeout: 20_000 },
    async () => {
      const thingino = await insertProviderAccount(ctx.db, {
        provider: 'thingino',
        name: 'Thingino',
      });
      await integrationManager.initializeAccount(thingino.id);
      const res = await app.inject({
        method: 'POST',
        url: '/api/devices',
        payload: {
          provider_account_id: thingino.id,
          external_id: 'metadata-cam',
          name: 'Metadata cam',
          type: 'camera',
          config: { origin: 'http://169.254.169.254', token: 'k' },
        },
      });
      assert.equal(res.statusCode, 400);
      assert.match(res.json<{ message: string }>().message, /link-local/);
    },
  );
});
