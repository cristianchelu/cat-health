import assert from 'node:assert/strict';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import type { FastifyInstance } from 'fastify';
import sharp from 'sharp';

import type { GetDeviceResponseDTO } from 'shared';
import type { IntegrationManager } from '../../src/services/devices/IntegrationManager.ts';
import { insertDevice, insertProviderAccount } from '../helpers/fixtures.ts';
import { createTestIntegrationManager } from '../helpers/integrationManager.ts';
import {
  createTestApp,
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../helpers/testDb.ts';

const ORIGIN = 'http://192.0.2.20';
const TOKEN = 'webui-token';

type Route = (url: URL) => Response | Promise<Response>;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

/** What a healthy camera answers, path by path. */
function healthyCamera(jpeg: Buffer): Record<string, Route> {
  return {
    '/x/agent.cgi/api/v1/device': () => json({ hostname: 'littercam' }),
    '/x/agent.cgi/api/v1/config': () =>
      json({
        storage: {
          autostart: false,
          channel: 0,
          device_path: '%hostname',
          duration: 60,
          filename: '%Y/%m/%d/%H-%M-%S',
          mount: '/mnt/mmcblk0p1',
        },
        backend: { name: 'prudynt' },
      }),
    '/x/agent.cgi/api/v1/runtime/all': () =>
      json({
        storage: { used_kib: 50, total_kib: 100 },
        recording: { active: false, configured_autostart: false },
      }),
    '/x/ch0.jpg': () =>
      new Response(new Uint8Array(jpeg), {
        status: 200,
        headers: { 'content-type': 'image/jpeg' },
      }),
  };
}

interface CameraDouble {
  urls: URL[];
}

/** Stands in for the camera; `routes` overrides `healthyCamera` per path. */
function cameraAnswering(
  jpeg: Buffer,
  routes: Record<string, Route> = {},
): CameraDouble {
  const table = { ...healthyCamera(jpeg), ...routes };
  const camera: CameraDouble = { urls: [] };
  mock.method(globalThis, 'fetch', async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    camera.urls.push(url);
    const route = table[url.pathname];
    if (!route) return new Response('', { status: 404 });
    return route(url);
  });
  return camera;
}

function unreachable(): Route {
  return () => {
    throw new TypeError(`fetch failed for ${ORIGIN}/?token=${TOKEN}`);
  };
}

async function getDevice(
  app: FastifyInstance,
  deviceId: number,
): Promise<GetDeviceResponseDTO> {
  const res = await app.inject({
    method: 'GET',
    url: `/api/devices/${deviceId}`,
  });
  return res.json<GetDeviceResponseDTO>();
}

/** `connect()` runs detached from `initialize()`; let it settle. */
async function statusSettles(
  app: FastifyInstance,
  deviceId: number,
  settled: (status: GetDeviceResponseDTO['status']) => boolean,
): Promise<GetDeviceResponseDTO['status']> {
  let seen = (await getDevice(app, deviceId)).status;
  for (let turn = 0; turn < 50 && !settled(seen); turn++) {
    await nextTurn();
    seen = (await getDevice(app, deviceId)).status;
  }
  return seen;
}

describe('Thingino provider over HTTP', () => {
  let ctx: TestDbContext;
  let app: FastifyInstance;
  let integrationManager: IntegrationManager;
  let accountId: number;
  let jpeg: Buffer;

  beforeEach(async () => {
    ctx = await createTestDb();
    jpeg = await sharp({
      create: { width: 16, height: 16, channels: 3, background: '#604080' },
    })
      .jpeg()
      .toBuffer();
    accountId = (
      await insertProviderAccount(ctx.db, {
        provider: 'thingino',
        name: 'Thingino cameras',
      })
    ).id;
    integrationManager = createTestIntegrationManager(ctx.db);
    app = await createTestApp(ctx, { integrationManager });
  });

  afterEach(async () => {
    // Stops each controller's heartbeat timer before fetch is restored.
    await integrationManager.shutdown();
    mock.restoreAll();
    await app.close();
    await destroyTestDb(ctx);
  });

  const insertCamera = () =>
    insertDevice(ctx.db, {
      provider_account_id: accountId,
      name: 'Littercam',
      type: 'camera',
      external_id: 'littercam',
      config: { origin: ORIGIN, token: TOKEN },
    });

  const register = (origin = ORIGIN) =>
    app.inject({
      method: 'POST',
      url: '/api/devices',
      payload: {
        provider_account_id: accountId,
        external_id: 'new-cam',
        name: 'New cam',
        type: 'camera',
        config: { origin, token: TOKEN },
      },
    });

  describe('registration', () => {
    it('registers a camera whose agent answers with the token', async () => {
      const camera = cameraAnswering(jpeg);
      await integrationManager.initializeAccount(accountId);

      const res = await register();

      assert.equal(res.statusCode, 200);
      assert.equal(camera.urls[0].searchParams.get('token'), TOKEN);
    });

    it('refuses a camera that refuses the token', async () => {
      cameraAnswering(jpeg, {
        '/x/agent.cgi/api/v1/device': () => json({ error: 'auth' }, 401),
      });
      await integrationManager.initializeAccount(accountId);

      const res = await register();

      assert.equal(res.statusCode, 400);
      assert.match(res.json<{ message: string }>().message, /401/);
    });

    it('refuses a camera that cannot be reached, without echoing the token', async () => {
      cameraAnswering(jpeg, { '/x/agent.cgi/api/v1/device': unreachable() });
      await integrationManager.initializeAccount(accountId);

      const res = await register();

      assert.equal(res.statusCode, 400);
      assert.doesNotMatch(
        res.json<{ message: string }>().message,
        /webui-token/,
      );
    });

    it('refuses an agent answer larger than any the agent sends', async () => {
      cameraAnswering(jpeg, {
        '/x/agent.cgi/api/v1/device': () =>
          new Response('{}', {
            status: 200,
            headers: { 'content-length': '2000001' },
          }),
      });
      await integrationManager.initializeAccount(accountId);

      const res = await register();

      assert.equal(res.statusCode, 400);
      assert.match(res.json<{ message: string }>().message, /larger than/);
    });
  });

  describe('snapshot', () => {
    it('serves the frame the camera answers', async () => {
      cameraAnswering(jpeg);
      const device = await insertCamera();
      await integrationManager.initializeAccount(accountId);

      const res = await app.inject({
        method: 'GET',
        url: `/api/devices/${device.id}/snapshot`,
      });

      assert.equal(res.statusCode, 200);
      assert.deepEqual(res.rawPayload, jpeg);
    });

    it('answers 502 for a frame past the size cap', async () => {
      cameraAnswering(jpeg, {
        '/x/ch0.jpg': () =>
          new Response('', {
            status: 200,
            headers: { 'content-length': '20000001' },
          }),
      });
      const device = await insertCamera();
      await integrationManager.initializeAccount(accountId);

      const res = await app.inject({
        method: 'GET',
        url: `/api/devices/${device.id}/snapshot`,
      });

      assert.equal(res.statusCode, 502);
    });

    it(
      'answers 502 when the camera refuses the snapshot',
      {
        todo: "ThinginoHttpError carries `status`, so Fastify answers with the camera's own 401",
      },
      async () => {
        cameraAnswering(jpeg, {
          '/x/ch0.jpg': () => new Response('', { status: 401 }),
        });
        const device = await insertCamera();
        await integrationManager.initializeAccount(accountId);

        const res = await app.inject({
          method: 'GET',
          url: `/api/devices/${device.id}/snapshot`,
        });

        assert.equal(res.statusCode, 502);
      },
    );
  });

  describe('health', () => {
    it('reports the camera online once it answers at start', async () => {
      cameraAnswering(jpeg);
      const device = await insertCamera();

      await integrationManager.initializeAccount(accountId);

      assert.equal(
        await statusSettles(app, device.id, (status) => status === 'online'),
        'online',
      );
    });

    it('reports the camera offline when it cannot be reached at start', async () => {
      cameraAnswering(jpeg, {
        '/x/agent.cgi/api/v1/config': unreachable(),
        '/x/agent.cgi/api/v1/runtime/all': unreachable(),
      });
      const device = await insertCamera();

      await integrationManager.initializeAccount(accountId);

      assert.equal(
        await statusSettles(app, device.id, (status) => status === 'offline'),
        'offline',
      );
    });

    it('keeps the account healthy while its camera is unreachable', async () => {
      cameraAnswering(jpeg, {
        '/x/agent.cgi/api/v1/config': unreachable(),
        '/x/agent.cgi/api/v1/runtime/all': unreachable(),
      });
      const device = await insertCamera();

      await integrationManager.initializeAccount(accountId);
      await statusSettles(app, device.id, (status) => status === 'offline');

      assert.equal(
        (await getDevice(app, device.id)).account_health_state,
        'ok',
      );
    });

    it(
      'never pings a camera whose start settles after shutdown',
      {
        todo: "connect()'s finally re-arms the heartbeat after disconnect(), so a stopped camera keeps being pinged",
      },
      async (t) => {
        t.mock.timers.enable({ apis: ['setTimeout'] });
        let releaseConfig: () => void = () => {};
        const configHeld = new Promise<void>((resolve) => {
          releaseConfig = resolve;
        });
        const healthy = healthyCamera(jpeg);
        const camera = cameraAnswering(jpeg, {
          '/x/agent.cgi/api/v1/config': async (url) => {
            await configHeld;
            return healthy['/x/agent.cgi/api/v1/config'](url);
          },
        });
        await insertCamera();
        await integrationManager.initializeAccount(accountId);

        await integrationManager.shutdown();
        releaseConfig();
        for (let turn = 0; turn < 20; turn++) await nextTurn();
        const pingsBefore = camera.urls.length;
        t.mock.timers.tick(30_000);
        for (let turn = 0; turn < 20; turn++) await nextTurn();

        assert.equal(camera.urls.length, pingsBefore);
      },
    );
  });
});
