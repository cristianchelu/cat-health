import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import type { FastifyInstance } from 'fastify';

import {
  isRecord,
  type GetDeviceResponseDTO,
  type GetProviderAccountsResponseDTO,
  type ProviderAccountDTO,
  type ProviderCapabilities,
} from 'shared';
import {
  createDeviceFriendlyAccountManager,
  createStubAccountManager,
} from '../helpers/accountManagerDoubles.ts';
import {
  insertDevice,
  insertProviderAccount,
  storedConfig,
} from '../helpers/fixtures.ts';
import { createTestIntegrationManager } from '../helpers/integrationManager.ts';
import {
  createTestApp,
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../helpers/testDb.ts';
import type {
  DeviceProvider,
  ProviderAccount,
} from '../../src/services/devices/types.ts';

/** A provider that signs in with a password, and remembers what it was probed with. */
class SignInProvider implements DeviceProvider {
  readonly name = 'sign-in';
  readonly category = 'devices';
  readonly internal = false;
  readonly capabilities: ProviderCapabilities = { supported_device_types: [] };
  probed: unknown[] = [];

  createAccountManager(account: ProviderAccount) {
    return createStubAccountManager({ accountId: account.id });
  }

  validateAccountConfig(config: unknown): boolean {
    return isRecord(config) && typeof config.password === 'string';
  }

  async probeAccountConfig(config: unknown): Promise<void> {
    this.probed.push(config);
  }
}

describe('stored secrets', () => {
  let ctx: TestDbContext;
  let app: FastifyInstance;
  const provider = new SignInProvider();

  describe('on accounts', () => {
    let accountId: number;

    before(async () => {
      ctx = await createTestDb();
      const integrationManager = createTestIntegrationManager(ctx.db);
      integrationManager.registerProvider(provider);
      app = await createTestApp(ctx, { integrationManager });
      const account = await insertProviderAccount(ctx.db, {
        provider: 'sign-in',
        name: 'Cloud',
        config: {
          email: 'me@example.com',
          password: 'hunter2',
        },
      });
      accountId = account.id;
    });

    after(async () => {
      await app.close();
      await destroyTestDb(ctx);
    });

    it('lists an account without its password, saying one is stored', async () => {
      const res = await app.inject({
        method: 'GET',
        url: '/api/devices/accounts',
      });
      const account = res
        .json<GetProviderAccountsResponseDTO>()
        .find((listed) => listed.id === accountId);
      assert.ok(account);
      assert.deepEqual(account.config, { email: 'me@example.com' });
      assert.deepEqual(account.stored_secrets, ['password']);
      assert.doesNotMatch(res.body, /hunter2/);
    });

    it('reads one account without its password', async () => {
      const res = await app.inject({
        method: 'GET',
        url: `/api/devices/accounts/${accountId}`,
      });
      assert.doesNotMatch(res.body, /hunter2/);
      assert.deepEqual(res.json<ProviderAccountDTO>().stored_secrets, [
        'password',
      ]);
    });

    it('keeps the stored password when an edit leaves it blank', async () => {
      const res = await app.inject({
        method: 'PATCH',
        url: `/api/devices/accounts/${accountId}`,
        payload: {
          config: { email: 'new@example.com', password: '' },
        },
      });
      assert.equal(res.statusCode, 200);
      assert.doesNotMatch(res.body, /hunter2/);
      const expected = { email: 'new@example.com', password: 'hunter2' };
      assert.deepEqual(
        await storedConfig(ctx.db, 'provider_account', accountId),
        expected,
      );
      assert.deepEqual(provider.probed.at(-1), expected);
    });

    it('replaces the stored password when an edit sends a new one', async () => {
      await app.inject({
        method: 'PATCH',
        url: `/api/devices/accounts/${accountId}`,
        payload: {
          config: { email: 'new@example.com', password: 'correct-horse' },
        },
      });
      const stored = await storedConfig(ctx.db, 'provider_account', accountId);
      assert.equal(stored.password, 'correct-horse');
    });

    // `SignInProvider` requires a password and lets the config leave `api_key` out.
    const accountWithApiKey = async () =>
      (
        await insertProviderAccount(ctx.db, {
          provider: 'sign-in',
          name: 'Keyed',
          config: {
            email: 'me@example.com',
            password: 'hunter2',
            api_key: 'k',
          },
        })
      ).id;

    it('removes a stored secret the provider can do without when an edit sends null', async () => {
      const id = await accountWithApiKey();

      const res = await app.inject({
        method: 'PATCH',
        url: `/api/devices/accounts/${id}`,
        payload: {
          config: { email: 'me@example.com', password: '', api_key: null },
        },
      });

      assert.equal(res.statusCode, 200);
      assert.deepEqual(res.json<ProviderAccountDTO>().stored_secrets, [
        'password',
      ]);
      assert.deepEqual(await storedConfig(ctx.db, 'provider_account', id), {
        email: 'me@example.com',
        password: 'hunter2',
      });
    });

    it('creates an account without a secret its config sends as null', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/devices/accounts',
        payload: {
          provider: 'sign-in',
          name: 'Fresh',
          config: {
            email: 'me@example.com',
            password: 'hunter2',
            api_key: null,
          },
        },
      });

      assert.equal(res.statusCode, 200);
      assert.deepEqual(
        await storedConfig(
          ctx.db,
          'provider_account',
          res.json<ProviderAccountDTO>().id,
        ),
        { email: 'me@example.com', password: 'hunter2' },
      );
    });

    it('refuses to remove a secret the provider requires', async () => {
      const id = await accountWithApiKey();

      const res = await app.inject({
        method: 'PATCH',
        url: `/api/devices/accounts/${id}`,
        payload: { config: { email: 'me@example.com', password: null } },
      });

      assert.equal(res.statusCode, 400);
      const stored = await storedConfig(ctx.db, 'provider_account', id);
      assert.equal(stored.password, 'hunter2');
    });
  });

  describe('on devices', () => {
    let deviceId: number;
    let accountId: number;
    let validations = 0;

    before(async () => {
      ctx = await createTestDb();
      const account = await insertProviderAccount(ctx.db, {
        provider: 'thingino',
        name: 'Thingino',
      });
      accountId = account.id;
      const manager = createDeviceFriendlyAccountManager(account.id);
      manager.validateDeviceConfig = async () => {
        validations += 1;
      };
      app = await createTestApp(ctx, {
        integrationManager: createTestIntegrationManager(ctx.db, {
          accountManagers: new Map([[account.id, manager]]),
        }),
      });
      const device = await insertDevice(ctx.db, {
        provider_account_id: account.id,
        name: 'Littercam',
        type: 'camera',
        external_id: 'littercam.local',
        config: { origin: 'http://littercam.local', token: 'cam-secret' },
      });
      deviceId = device.id;
    });

    after(async () => {
      await app.close();
      await destroyTestDb(ctx);
    });

    it('reads a device without its token, saying one is stored', async () => {
      const res = await app.inject({
        method: 'GET',
        url: `/api/devices/${deviceId}`,
      });
      const device = res.json<GetDeviceResponseDTO>();
      assert.deepEqual(device.config, { origin: 'http://littercam.local' });
      assert.deepEqual(device.stored_secrets, ['token']);
    });

    it('lists devices without their tokens', async () => {
      const res = await app.inject({ method: 'GET', url: '/api/devices' });
      assert.equal(res.statusCode, 200);
      assert.doesNotMatch(res.body, /cam-secret/);
    });

    it('keeps the token when the config is sent back as it was shown', async () => {
      const res = await app.inject({
        method: 'PATCH',
        url: `/api/devices/${deviceId}`,
        payload: {
          name: 'Hall cam',
          config: { origin: 'http://littercam.local' },
        },
      });
      assert.equal(res.statusCode, 200);
      assert.doesNotMatch(res.body, /cam-secret/);
      assert.equal(validations, 0);
      assert.deepEqual(await storedConfig(ctx.db, 'device', deviceId), {
        origin: 'http://littercam.local',
        token: 'cam-secret',
      });
    });

    it('does not re-check a config sent back unchanged when its secret is stored first', async () => {
      const device = await insertDevice(ctx.db, {
        provider_account_id: accountId,
        name: 'Hallway cam',
        type: 'camera',
        external_id: 'hallway-cam',
        config: { token: 'cam-secret', origin: 'http://hallway.local' },
      });
      const before = validations;

      const res = await app.inject({
        method: 'PATCH',
        url: `/api/devices/${device.id}`,
        payload: { config: { origin: 'http://hallway.local' } },
      });

      assert.equal(res.statusCode, 200);
      assert.equal(validations, before);
    });
  });
});
