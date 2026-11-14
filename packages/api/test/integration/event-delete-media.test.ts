import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';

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

describe('deleting an event with media', () => {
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

  it("releases the children's media along with its own", async () => {
    const pet = await insertPet(ctx.db, { name: 'Tidy' });
    const meal = await insertFoodIntakeEvent(ctx.db, {
      pet_id: pet.id,
      amount: 30,
      food_type: 'wet',
    });
    const child = await insertWeightMeasurementEvent(ctx.db, {
      pet_id: pet.id,
      parent_event_id: meal.id,
      weight: 4000,
    });
    const files = [
      await attachFile(ctx.db, mediaRoot, meal.id, 'meal.jpg'),
      await attachFile(ctx.db, mediaRoot, child.id, 'child.jpg'),
    ];

    const res = await app.inject({
      method: 'DELETE',
      url: `/api/events/${meal.id}`,
    });
    assert.equal(res.statusCode, 200);

    const links = await ctx.db
      .selectFrom('media_link')
      .select('id')
      .where('entity_id', 'in', [String(meal.id), String(child.id)])
      .execute();
    assert.deepEqual(links, []);
    assert.deepEqual(
      files.map((file) => existsSync(file)),
      [false, false],
    );
  });
});
