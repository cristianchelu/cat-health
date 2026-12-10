import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { afterEach, beforeEach, describe, it } from 'node:test';
import type { FastifyInstance } from 'fastify';

import type { IntegrationManager } from '../../src/services/devices/IntegrationManager.ts';
import { insertProviderAccount } from '../helpers/fixtures.ts';
import { createTestIntegrationManager } from '../helpers/integrationManager.ts';
import {
  createTestApp,
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../helpers/testDb.ts';

const TOKEN = 'webui-token';

describe('Thingino redirects', () => {
  let ctx: TestDbContext;
  let app: FastifyInstance;
  let integrationManager: IntegrationManager;
  let accountId: number;
  let servers: Server[];
  let elsewhereUrls: string[];

  const listen = async (
    handler: Parameters<typeof createServer>[1],
  ): Promise<string> => {
    const server = createServer(handler);
    servers.push(server);
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve),
    );
    const address = server.address();
    if (!address || typeof address === 'string') {
      throw new Error('The camera double has no TCP address');
    }
    return `http://127.0.0.1:${address.port}`;
  };

  /** A camera that answers every request with a redirect to `target(path)`. */
  const redirectingCamera = (target: (path: string) => string) =>
    listen((request, response) => {
      response.writeHead(302, { Location: target(request.url ?? '/') });
      response.end();
    });

  const register = (origin: string) =>
    app.inject({
      method: 'POST',
      url: '/api/devices',
      payload: {
        provider_account_id: accountId,
        external_id: 'redirecting',
        name: 'Redirecting cam',
        type: 'camera',
        config: { origin, token: TOKEN },
      },
    });

  beforeEach(async () => {
    ctx = await createTestDb();
    servers = [];
    elsewhereUrls = [];
    accountId = (
      await insertProviderAccount(ctx.db, {
        provider: 'thingino',
        name: 'Thingino cameras',
      })
    ).id;
    integrationManager = createTestIntegrationManager(ctx.db);
    await integrationManager.initializeAccount(accountId);
    app = await createTestApp(ctx, { integrationManager });
  });

  afterEach(async () => {
    await integrationManager.shutdown();
    await app.close();
    for (const server of servers) {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
    await destroyTestDb(ctx);
  });

  // The camera echoes the request, token included, into the Location it
  // sends, so following it naively hands the token to another host. The
  // other host refuses, so no device is registered and nothing keeps polling.
  it('never sends the token to the host a camera redirects to', async () => {
    const elsewhere = await listen((request, response) => {
      elsewhereUrls.push(request.url ?? '');
      response.writeHead(401);
      response.end();
    });
    const camera = await redirectingCamera((path) => `${elsewhere}${path}`);

    await register(camera);

    assert.ok(elsewhereUrls.length > 0);
    for (const url of elsewhereUrls) assert.doesNotMatch(url, /webui-token/);
  });

  it(
    'refuses a redirect to a link-local address',
    { timeout: 20_000 },
    async () => {
      const camera = await redirectingCamera(
        (path) => `http://169.254.169.254${path}`,
      );

      const res = await register(camera);

      assert.equal(res.statusCode, 400);
      assert.match(res.json<{ message: string }>().message, /link-local/);
    },
  );
});
