import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import type { FastifyInstance } from 'fastify';
import type { GetAccountPublishingResponseDTO } from 'shared';

import { insertPet, insertProviderAccount } from '../helpers/fixtures.ts';
import { createTestIntegrationManager } from '../helpers/integrationManager.ts';
import {
  createTestApp,
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../helpers/testDb.ts';

describe('publishing account routes', () => {
  let ctx: TestDbContext;
  let app: FastifyInstance;

  before(async () => {
    ctx = await createTestDb();
    app = await createTestApp(ctx, {
      integrationManager: createTestIntegrationManager(ctx.db),
    });
  });

  after(async () => {
    await app.close();
    await destroyTestDb(ctx);
  });

  // Never started: these routes answer from the stored row.
  const homeAssistant = (enabled: 0 | 1 = 0) =>
    insertProviderAccount(ctx.db, {
      provider: 'home_assistant',
      config: { via: { kind: 'mqtt', account_id: 999_999 } },
      enabled,
    });

  it('lists each open profile with every group and whether something feeds it', async () => {
    const pet = await insertPet(ctx.db, { name: 'Luna' });
    const account = await homeAssistant();

    const res = await app.inject({
      method: 'GET',
      url: `/api/devices/accounts/${account.id}/publishing`,
    });

    assert.equal(res.statusCode, 200);
    const listed = res
      .json<GetAccountPublishingResponseDTO>()
      .pets.find((candidate) => candidate.pet_id === pet.id);
    assert.deepEqual(
      listed?.groups.map((group) => [group.group, group.available]),
      [
        ['presence', true],
        ['weight', false],
        ['litterbox', false],
        ['water', false],
        ['food', false],
        ['photo', false],
      ],
    );
  });

  it('answers 404 for an account whose provider publishes nothing', async () => {
    const account = await insertProviderAccount(ctx.db, { provider: 'mqtt' });

    const res = await app.inject({
      method: 'GET',
      url: `/api/devices/accounts/${account.id}/publishing`,
    });

    assert.equal(res.statusCode, 404);
  });

  it('refuses to clear what a switched-on account published', async () => {
    const account = await homeAssistant(1);

    const res = await app.inject({
      method: 'DELETE',
      url: `/api/devices/accounts/${account.id}/publishing`,
    });

    assert.equal(res.statusCode, 409);
  });

  it('refuses to clear while the broker cannot be reached, and says why', async () => {
    const account = await homeAssistant();

    const res = await app.inject({
      method: 'DELETE',
      url: `/api/devices/accounts/${account.id}/publishing`,
    });

    assert.equal(res.statusCode, 409);
    assert.match(res.json<{ message: string }>().message, /broker/);
  });
});
