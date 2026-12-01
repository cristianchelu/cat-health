import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import type { FastifyInstance } from 'fastify';

import { insertPet } from '../helpers/fixtures.ts';
import {
  createTestApp,
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../helpers/testDb.ts';
import { EventBus } from '../../src/services/devices/EventBus.ts';

describe('record.changed', () => {
  let ctx: TestDbContext;
  let app: FastifyInstance;
  const eventBus = new EventBus();
  let heard = 0;

  before(async () => {
    ctx = await createTestDb();
    app = await createTestApp(ctx, { eventBus });
    eventBus.subscribe('record.changed', () => {
      heard += 1;
    });
  });

  beforeEach(() => {
    heard = 0;
  });

  after(async () => {
    await app.close();
    await destroyTestDb(ctx);
  });

  it('follows a write that succeeded', async () => {
    const pet = await insertPet(ctx.db, { name: 'Luna' });

    const res = await app.inject({
      method: 'PATCH',
      url: `/api/pets/${pet.id}`,
      payload: { name: 'Luna Bella' },
    });

    assert.equal(res.statusCode, 200);
    assert.equal(heard, 1);
  });

  it('does not follow a read', async () => {
    await app.inject({ method: 'GET', url: '/api/pets' });

    assert.equal(heard, 0);
  });

  it('does not follow a write that was refused', async () => {
    const res = await app.inject({
      method: 'PATCH',
      url: '/api/pets/999999',
      payload: { name: 'Nobody' },
    });

    assert.equal(res.statusCode, 404);
    assert.equal(heard, 0);
  });
});
