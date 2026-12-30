import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import type { FastifyInstance } from 'fastify';
import type { GetFoodDTO } from 'shared';

import {
  createTestApp,
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../helpers/testDb.ts';

describe('foods API', () => {
  let ctx: TestDbContext;
  let app: FastifyInstance;

  before(async () => {
    ctx = await createTestDb();
    app = await createTestApp(ctx);
  });

  after(async () => {
    await app.close();
    await destroyTestDb(ctx);
  });

  it('creates, updates, and deletes a food catalog entry', async () => {
    const create = await app.inject({
      method: 'POST',
      url: '/api/foods',
      payload: {
        name: 'Kibble Plus',
        food_type: 'complete_dry',
        calories_per_100g: 380,
      },
    });

    assert.equal(create.statusCode, 200);
    const created = create.json();
    assert.equal(created.name, 'Kibble Plus');
    assert.equal(created.food_type, 'complete_dry');

    const patch = await app.inject({
      method: 'PATCH',
      url: `/api/foods/${created.id}`,
      payload: { name: 'Kibble Plus XL' },
    });
    assert.equal(patch.statusCode, 200);
    assert.equal(patch.json().name, 'Kibble Plus XL');

    const list = await app.inject({ method: 'GET', url: '/api/foods' });
    assert.equal(list.statusCode, 200);
    assert.equal(list.json().length, 1);

    const del = await app.inject({
      method: 'DELETE',
      url: `/api/foods/${created.id}`,
    });
    assert.equal(del.statusCode, 200);
    assert.equal(del.json().success, true);

    const empty = await app.inject({ method: 'GET', url: '/api/foods' });
    assert.equal(empty.json().length, 0);
  });

  it('persists explicit null optional numerics (not coerced to 0)', async () => {
    const create = await app.inject({
      method: 'POST',
      url: '/api/foods',
      payload: {
        name: 'Unset Nutrition Food',
        food_type: 'complete_wet',
        moisture_percent: null,
        calories_per_100g: null,
        serving_size_g: null,
      },
    });

    assert.equal(create.statusCode, 200);
    const created = create.json();
    assert.equal(created.moisture_percent, null);
    assert.equal(created.calories_per_100g, null);
    assert.equal(created.serving_size_g, null);

    const patch = await app.inject({
      method: 'PATCH',
      url: `/api/foods/${created.id}`,
      payload: {
        moisture_percent: 0,
        serving_size_g: null,
      },
    });
    assert.equal(patch.statusCode, 200);
    const patched = patch.json();
    assert.equal(patched.moisture_percent, 0);
    assert.equal(patched.serving_size_g, null);

    const get = await app.inject({
      method: 'GET',
      url: `/api/foods/${created.id}`,
    });
    assert.equal(get.statusCode, 200);
    assert.equal(get.json().moisture_percent, 0);
    assert.equal(get.json().serving_size_g, null);
  });

  it('stores patched nutrients and reads them back', async () => {
    const create = await app.inject({
      method: 'POST',
      url: '/api/foods',
      payload: { name: 'Pate', food_type: 'complete_wet' },
    });
    const nutrients = [{ nutrient: 'protein', unit: 'percent', value: 11 }];

    const patch = await app.inject({
      method: 'PATCH',
      url: `/api/foods/${create.json<GetFoodDTO>().id}`,
      payload: { nutrients },
    });
    assert.equal(patch.statusCode, 200);
    assert.deepEqual(patch.json<GetFoodDTO>().nutrients, nutrients);

    const get = await app.inject({
      method: 'GET',
      url: `/api/foods/${create.json<GetFoodDTO>().id}`,
    });
    assert.deepEqual(get.json<GetFoodDTO>().nutrients, nutrients);
  });

  it('answers an empty patch with the food unchanged', async () => {
    const create = await app.inject({
      method: 'POST',
      url: '/api/foods',
      payload: { name: 'Untouched', food_type: 'treat' },
    });
    const created = create.json<GetFoodDTO>();

    const patch = await app.inject({
      method: 'PATCH',
      url: `/api/foods/${created.id}`,
      payload: {},
    });
    assert.equal(patch.statusCode, 200);
    assert.deepEqual(patch.json<GetFoodDTO>(), created);
  });

  it('stores a UPC-A barcode as entered', async () => {
    const create = await app.inject({
      method: 'POST',
      url: '/api/foods',
      payload: {
        name: 'Imported Pate',
        food_type: 'complete_wet',
        barcode: '036000291452',
      },
    });

    assert.equal(create.statusCode, 200);
    const get = await app.inject({
      method: 'GET',
      url: `/api/foods/${create.json<GetFoodDTO>().id}`,
    });
    assert.equal(get.json<GetFoodDTO>().barcode, '036000291452');
  });

  it('refuses a barcode of no GTIN length', async () => {
    const create = await app.inject({
      method: 'POST',
      url: '/api/foods',
      payload: {
        name: 'Typo Pate',
        food_type: 'complete_wet',
        barcode: '59012341234',
      },
    });

    assert.equal(create.statusCode, 400);
  });

  for (const { method, payload } of [
    { method: 'GET' },
    { method: 'PATCH', payload: { name: 'Nobody' } },
    { method: 'DELETE' },
  ] as const) {
    it(`answers ${method} with a 404 for a food that does not exist`, async () => {
      const res = await app.inject({
        method,
        url: '/api/foods/70001',
        payload,
      });

      assert.equal(res.statusCode, 404);
    });
  }
});
