import assert from 'node:assert/strict';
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

/** An address literal, so `fetchDeviceUrl` has no name to resolve. */
const SNAPSHOT_URL = 'http://192.0.2.10/snap.jpg';

interface SentRequest {
  url: string;
  init: RequestInit | undefined;
}

/** Stands in for the camera; every request it receives is kept in `sent`. */
function answerWith(
  respond: () => Response | Promise<Response>,
): SentRequest[] {
  const sent: SentRequest[] = [];
  mock.method(
    globalThis,
    'fetch',
    async (input: RequestInfo | URL, init?: RequestInit) => {
      sent.push({ url: String(input), init });
      return respond();
    },
  );
  return sent;
}

function jpegResponse(body: Buffer): Response {
  return new Response(new Uint8Array(body), {
    status: 200,
    headers: { 'content-type': 'image/jpeg' },
  });
}

describe('camera provider over HTTP', () => {
  let ctx: TestDbContext;
  let app: FastifyInstance;
  let integrationManager: IntegrationManager;
  let accountId: number;
  let jpeg: Buffer;

  beforeEach(async () => {
    ctx = await createTestDb();
    jpeg = await sharp({
      create: { width: 16, height: 16, channels: 3, background: '#406080' },
    })
      .jpeg()
      .toBuffer();
    accountId = (
      await insertProviderAccount(ctx.db, {
        provider: 'camera',
        name: 'Cameras',
      })
    ).id;
    integrationManager = createTestIntegrationManager(ctx.db);
    await integrationManager.initializeAccount(accountId);
    app = await createTestApp(ctx, { integrationManager });
  });

  afterEach(async () => {
    mock.restoreAll();
    await app.close();
    await destroyTestDb(ctx);
  });

  const cameraAt = async (snapshotUrl: string) =>
    insertDevice(ctx.db, {
      provider_account_id: accountId,
      name: 'Hall cam',
      type: 'camera',
      external_id: 'hall',
      config: { snapshotUrl },
    });

  const snapshotOf = (deviceId: number) =>
    app.inject({ method: 'GET', url: `/api/devices/${deviceId}/snapshot` });

  const register = (snapshotUrl: string) =>
    app.inject({
      method: 'POST',
      url: '/api/devices',
      payload: {
        provider_account_id: accountId,
        external_id: 'new-cam',
        name: 'New cam',
        type: 'camera',
        config: { snapshotUrl },
      },
    });

  describe('snapshot', () => {
    it('serves the frame the camera answers', async () => {
      answerWith(() => jpegResponse(jpeg));
      const camera = await cameraAt(SNAPSHOT_URL);

      const res = await snapshotOf(camera.id);

      assert.equal(res.statusCode, 200);
      assert.equal(res.headers['content-type'], 'image/jpeg');
      assert.deepEqual(res.rawPayload, jpeg);
    });

    it('sends credentials written into the URL as Basic auth, not in the URL', async () => {
      const sent = answerWith(() => jpegResponse(jpeg));
      const registered = await register(
        'http://admin:p%40ss@192.0.2.10/snap.jpg',
      );

      const snapshot = await snapshotOf(
        registered.json<GetDeviceResponseDTO>().id,
      );

      // The first request is registration's reachability check; the second is the snapshot.
      assert.deepEqual(
        [registered.statusCode, snapshot.statusCode, sent.length],
        [200, 200, 2],
      );
      const request = sent[1];
      assert.equal(request?.url, SNAPSHOT_URL);
      assert.equal(
        new Headers(request?.init?.headers).get('authorization'),
        `Basic ${Buffer.from('admin:p@ss').toString('base64')}`,
      );
    });

    it('asks the camera under a deadline', async () => {
      const sent = answerWith(() => jpegResponse(jpeg));
      const camera = await cameraAt(SNAPSHOT_URL);

      await snapshotOf(camera.id);

      assert.ok(sent[0].init?.signal instanceof AbortSignal);
    });

    it('refuses a frame whose declared length is past the cap', async () => {
      answerWith(
        () =>
          new Response('', {
            status: 200,
            headers: { 'content-length': '20000001' },
          }),
      );
      const camera = await cameraAt(SNAPSHOT_URL);

      const res = await snapshotOf(camera.id);

      assert.equal(res.statusCode, 502);
    });

    it(
      'answers 502 when the camera refuses the snapshot',
      { todo: 'a non-2xx snapshot from a camera surfaces as a 500, not a 502' },
      async () => {
        answerWith(() => new Response('Unauthorized', { status: 401 }));
        const camera = await cameraAt(SNAPSHOT_URL);

        const res = await snapshotOf(camera.id);

        assert.equal(res.statusCode, 502);
      },
    );

    it(
      'answers 502 when the camera cannot be reached',
      {
        todo: 'a timed-out or unreachable camera surfaces as a 500, not a 502',
      },
      async () => {
        answerWith(() => {
          throw new DOMException('The operation timed out.', 'TimeoutError');
        });
        const camera = await cameraAt(SNAPSHOT_URL);

        const res = await snapshotOf(camera.id);

        assert.equal(res.statusCode, 502);
      },
    );
  });

  describe('registration', () => {
    it('registers a camera whose URL answers a picture', async () => {
      answerWith(() => jpegResponse(jpeg));

      const res = await register(SNAPSHOT_URL);

      assert.equal(res.statusCode, 200);
    });

    it('refuses a camera whose URL answers a login page', async () => {
      answerWith(
        () =>
          new Response('<html><form>Sign in</form></html>', {
            status: 200,
            headers: { 'content-type': 'text/html' },
          }),
      );

      const res = await register(SNAPSHOT_URL);

      assert.equal(res.statusCode, 400);
      assert.match(
        res.json<{ message: string }>().message,
        /Failed to validate snapshot URL/,
      );
    });

    it('refuses a camera that refuses the snapshot', async () => {
      answerWith(() => new Response('Unauthorized', { status: 401 }));

      const res = await register(SNAPSHOT_URL);

      assert.equal(res.statusCode, 400);
    });

    it('refuses a camera that cannot be reached', async () => {
      answerWith(() => {
        throw new TypeError('fetch failed');
      });

      const res = await register(SNAPSHOT_URL);

      assert.equal(res.statusCode, 400);
      assert.match(res.json<{ message: string }>().message, /fetch failed/);
    });
  });

  describe('health', () => {
    it('keeps the account healthy while one camera fails', async () => {
      answerWith(() => new Response('', { status: 503 }));
      const camera = await cameraAt(SNAPSHOT_URL);
      await snapshotOf(camera.id);

      const res = await app.inject({
        method: 'GET',
        url: `/api/devices/${camera.id}`,
      });

      assert.equal(res.json<GetDeviceResponseDTO>().account_health_state, 'ok');
    });

    it('reports the camera online once a frame arrives', async () => {
      answerWith(() => jpegResponse(jpeg));
      const camera = await cameraAt(SNAPSHOT_URL);
      await snapshotOf(camera.id);

      const res = await app.inject({
        method: 'GET',
        url: `/api/devices/${camera.id}`,
      });

      assert.equal(res.json<GetDeviceResponseDTO>().status, 'online');
    });

    it(
      'reports the camera offline once its snapshot fails',
      {
        todo: 'a camera stays online after its snapshot fails; nothing reports it offline',
      },
      async () => {
        answerWith(() => jpegResponse(jpeg));
        const camera = await cameraAt(SNAPSHOT_URL);
        await snapshotOf(camera.id);
        mock.restoreAll();
        answerWith(() => {
          throw new TypeError('fetch failed');
        });
        await snapshotOf(camera.id);

        const res = await app.inject({
          method: 'GET',
          url: `/api/devices/${camera.id}`,
        });

        assert.equal(res.json<GetDeviceResponseDTO>().status, 'offline');
      },
    );
  });
});
