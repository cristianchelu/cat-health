import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import { subDays } from 'date-fns';
import type {
  FoodTrendsResponseDTO,
  GetEventMediaResponseDTO,
  GetEventsResponseDTO,
  GetEventWithChildrenDTO,
} from 'shared';

import type { Database } from '../../src/database/index.ts';
import {
  insertFoodIntakeEvent,
  insertPet,
  insertWeightMeasurementEvent,
} from '../helpers/fixtures.ts';
import {
  createTestApp,
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../helpers/testDb.ts';

/** A file under the media root, recorded and linked to `eventId`. */
async function attachFile(
  db: Kysely<Database>,
  mediaRoot: string,
  eventId: number,
  name: string,
): Promise<string> {
  await writeFile(join(mediaRoot, name), 'bytes');
  const now = Math.floor(Date.now() / 1000);
  const media = await db
    .insertInto('media')
    .values({
      file_path: name,
      mime_type: 'image/jpeg',
      file_size: 5,
      description: null,
      metadata: {},
      created_at: now,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  await db
    .insertInto('media_link')
    .values({
      media_id: media.id,
      entity_type: 'event',
      entity_id: String(eventId),
      relation: 'attachment',
      created_at: now,
    })
    .execute();
  return join(mediaRoot, name);
}

describe('a deleted event', () => {
  let ctx: TestDbContext;
  let app: FastifyInstance;
  let mediaRoot: string;
  const previousMediaPath = process.env.MEDIA_PATH;

  before(async () => {
    mediaRoot = await mkdtemp(join(tmpdir(), 'cat-health-media-'));
    process.env.MEDIA_PATH = mediaRoot;
    ctx = await createTestDb();
    app = await createTestApp(ctx);
  });

  after(async () => {
    await app.close();
    await destroyTestDb(ctx);
    process.env.MEDIA_PATH = previousMediaPath;
    await rm(mediaRoot, { recursive: true, force: true });
  });

  const remove = async (id: number) => {
    const res = await app.inject({
      method: 'DELETE',
      url: `/api/events/${id}`,
    });
    assert.equal(res.statusCode, 200);
  };

  const mealWithPhoto = async (photo: string) => {
    const pet = await insertPet(ctx.db, { name: photo });
    const meal = await insertFoodIntakeEvent(ctx.db, {
      pet_id: pet.id,
      amount: 30,
      nutrients: { calories: 30 },
      timestamp: subDays(new Date(), 1),
      food_type: 'wet',
    });
    const child = await insertWeightMeasurementEvent(ctx.db, {
      pet_id: pet.id,
      parent_event_id: meal.id,
      weight: 4000,
    });
    const file = await attachFile(ctx.db, mediaRoot, meal.id, photo);
    return { pet, meal, child, file };
  };

  it('is in no list, its children included', async () => {
    const { pet, meal } = await mealWithPhoto('listed.jpg');

    await remove(meal.id);

    const res = await app.inject({
      method: 'GET',
      url: `/api/events?pet_id=${pet.id}&includeChildren=true`,
    });
    assert.equal(res.json<GetEventsResponseDTO>().total, 0);
  });

  it('is in the list of deleted events, alone', async () => {
    const { pet, meal } = await mealWithPhoto('deleted-list.jpg');
    await insertFoodIntakeEvent(ctx.db, {
      pet_id: pet.id,
      food_type: 'dry',
      amount: 5,
    });

    await remove(meal.id);

    const res = await app.inject({
      method: 'GET',
      url: `/api/events?pet_id=${pet.id}&deleted=true`,
    });
    const { data } = res.json<GetEventsResponseDTO>();
    assert.deepEqual(
      data.map(({ id, deleted }) => ({ id, deleted })),
      [{ id: meal.id, deleted: true }],
    );
  });

  it('can still be opened, with what was deleted with it', async () => {
    const { pet, meal, child } = await mealWithPhoto('opened.jpg');
    const deletedBefore = await insertWeightMeasurementEvent(ctx.db, {
      pet_id: pet.id,
      parent_event_id: meal.id,
      weight: 3000,
    });
    await ctx.db
      .updateTable('event_record')
      .set({ deleted_at: new Date('2026-12-01T10:00:00.000Z') })
      .where('id', '=', deletedBefore.id)
      .execute();

    await remove(meal.id);

    const res = await app.inject({
      method: 'GET',
      url: `/api/events/${meal.id}`,
    });
    const event = res.json<GetEventWithChildrenDTO>();
    assert.equal(event.deleted, true);
    assert.deepEqual(
      event.children.map(({ id }) => id),
      [child.id],
    );
  });

  it('keeps its photos', async () => {
    const { meal, file } = await mealWithPhoto('kept.jpg');

    await remove(meal.id);

    assert.equal(existsSync(file), true);
    const res = await app.inject({
      method: 'GET',
      url: `/api/events/${meal.id}/media`,
    });
    assert.equal(res.json<GetEventMediaResponseDTO>().length, 1);
  });

  it('takes no more edits', async () => {
    const { meal } = await mealWithPhoto('edited.jpg');
    await remove(meal.id);

    const res = await app.inject({
      method: 'PATCH',
      url: `/api/events/${meal.id}`,
      payload: { note: 'too late' },
    });

    assert.equal(res.statusCode, 404);
  });

  it('does not count towards what the cat ate', async () => {
    const { pet, meal } = await mealWithPhoto('counted.jpg');
    const eaten = async () => {
      const res = await app.inject({
        method: 'GET',
        url: `/api/events/food-trends/${pet.id}?days=3`,
      });
      assert.equal(res.statusCode, 200, res.body);
      return res
        .json<FoodTrendsResponseDTO>()
        .reduce((sum, day) => sum + day.amount, 0);
    };
    assert.equal(await eaten(), 30);

    await remove(meal.id);

    assert.equal(await eaten(), 0);
  });
});
