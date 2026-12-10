import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import type { FastifyInstance, InjectOptions } from 'fastify';

import {
  createTestApp,
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../helpers/testDb.ts';

describe('host allow-list', () => {
  let ctx: TestDbContext;
  let app: FastifyInstance;
  let configured: FastifyInstance;

  before(async () => {
    ctx = await createTestDb();
    app = await createTestApp(ctx);
    process.env.ALLOWED_HOSTS = 'pets.example.com, *.ui.nabu.casa';
    configured = await createTestApp(ctx);
    delete process.env.ALLOWED_HOSTS;
  });

  after(async () => {
    await app.close();
    await configured.close();
    await destroyTestDb(ctx);
  });

  const get = (target: FastifyInstance, host: string, url = '/api/pets') =>
    target.inject({ method: 'GET', url, headers: { host } });

  for (const host of [
    'localhost:3000',
    '192.168.1.20:3000',
    '[::1]:3000',
    '[fd00::5]',
    'hub:3000',
    'cat-health.local',
    'pets.home.arpa',
    'hub.lan:3000',
    'api.localhost',
    'cat-health.internal',
  ]) {
    it(`serves a request for ${host}`, async () => {
      assert.equal((await get(app, host)).statusCode, 200);
    });
  }

  it('refuses a public name, as a rebound page would send', async () => {
    const res = await get(app, 'rebind.evil.example:3000');
    assert.equal(res.statusCode, 403);
    assert.equal(res.json<{ error: string }>().error, 'Forbidden');
  });

  it('refuses a name that only ends like a local one', async () => {
    assert.equal((await get(app, 'evil-local:3000.example')).statusCode, 403);
    assert.equal(
      (await get(app, 'notlan.example.lan.evil.com')).statusCode,
      403,
    );
  });

  it('serves a name listed in ALLOWED_HOSTS', async () => {
    assert.equal((await get(configured, 'pets.example.com')).statusCode, 200);
  });

  it('serves a subdomain of a wildcard entry, but not the bare domain', async () => {
    assert.equal(
      (await get(configured, 'abcdef.ui.nabu.casa')).statusCode,
      200,
    );
    assert.equal((await get(configured, 'ui.nabu.casa')).statusCode, 403);
  });

  // Home Assistant's ingress proxy strips its own prefix from the path, names
  // it in X-Ingress-Path, and copies the browser's Host header through
  // unchanged, so the app sees the address the user typed to reach Home
  // Assistant.
  it('serves Home Assistant ingress reached on its local address', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/pets',
      headers: {
        host: 'homeassistant.local:8123',
        'x-ingress-path': '/api/hassio_ingress/abc123',
      },
    });
    assert.equal(res.statusCode, 200);
  });

  it('serves Home Assistant ingress reached remotely once its name is allowed', async () => {
    const remote: InjectOptions = {
      method: 'GET',
      url: '/api/pets',
      headers: {
        host: 'abcdef.ui.nabu.casa',
        'x-ingress-path': '/api/hassio_ingress/abc123',
      },
    };
    assert.equal((await app.inject(remote)).statusCode, 403);
    assert.equal((await configured.inject(remote)).statusCode, 200);
  });
});
