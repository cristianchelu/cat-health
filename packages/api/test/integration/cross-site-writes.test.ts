import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import type { FastifyInstance } from 'fastify';
import type { GetPetResponseDTO } from 'shared';

import { insertPet } from '../helpers/fixtures.ts';
import {
  createTestApp,
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../helpers/testDb.ts';

const TRUSTED_ORIGIN = 'https://pets.example';

describe('cross-site writes', () => {
  let ctx: TestDbContext;
  let app: FastifyInstance;
  let petId: number;

  before(async () => {
    ctx = await createTestDb();
    process.env.CORS_ALLOWED_ORIGINS = TRUSTED_ORIGIN;
    app = await createTestApp(ctx);
    petId = (await insertPet(ctx.db, { name: 'Mochi' })).id;
  });

  after(async () => {
    delete process.env.CORS_ALLOWED_ORIGINS;
    await app.close();
    await destroyTestDb(ctx);
  });

  // What a page on another site can send without a preflight: a simple POST
  // with a text/plain body, which this route never reads.
  const closeProfile = (headers: Record<string, string>) =>
    app.inject({
      method: 'POST',
      url: `/api/pets/${petId}/close-profile`,
      headers: { 'content-type': 'text/plain', ...headers },
      payload: '',
    });

  it('refuses a write a browser marks as cross-site', async () => {
    const res = await closeProfile({
      'sec-fetch-site': 'cross-site',
      origin: 'https://evil.example',
    });
    assert.equal(res.statusCode, 403);
    const pet = await app.inject({ method: 'GET', url: `/api/pets/${petId}` });
    assert.equal(pet.json<GetPetResponseDTO>().closed_at, null);
  });

  it('accepts a cross-site write from an origin CORS allows', async () => {
    const res = await closeProfile({
      'sec-fetch-site': 'cross-site',
      origin: TRUSTED_ORIGIN,
    });
    assert.equal(res.statusCode, 200);
  });

  it('accepts a write from the app itself', async () => {
    const res = await closeProfile({ 'sec-fetch-site': 'same-origin' });
    assert.equal(res.statusCode, 200);
  });

  it('accepts a write from a client that is not a browser', async () => {
    const res = await closeProfile({});
    assert.equal(res.statusCode, 200);
  });

  it('still serves a cross-site read', async () => {
    const res = await app.inject({
      method: 'GET',
      url: `/api/pets/${petId}`,
      headers: { 'sec-fetch-site': 'cross-site' },
    });
    assert.equal(res.statusCode, 200);
  });
});
