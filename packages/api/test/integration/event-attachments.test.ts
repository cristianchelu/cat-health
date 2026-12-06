import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { FastifyInstance } from 'fastify';
import type {
  GetEventDTO,
  GetEventMediaResponseDTO,
  PostUploadResponseDTO,
} from 'shared';

import { readStagedUpload } from '../../src/services/media/stagedUploads.ts';
import { insertFoodIntakeEvent, insertPet } from '../helpers/fixtures.ts';
import {
  createTestApp,
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../helpers/testDb.ts';

const PDF = Buffer.from('%PDF-1.4\n%%EOF\n');

describe('event attachments', () => {
  let ctx: TestDbContext;
  let app: FastifyInstance;
  let mediaRoot: string;
  let tempRoot: string;
  let petId: number;
  const previous = {
    media: process.env.MEDIA_PATH,
    temp: process.env.MEDIA_TEMP_PATH,
  };

  before(async () => {
    mediaRoot = await mkdtemp(join(tmpdir(), 'cat-health-media-'));
    tempRoot = await mkdtemp(join(tmpdir(), 'cat-health-temp-'));
    process.env.MEDIA_PATH = mediaRoot;
    process.env.MEDIA_TEMP_PATH = tempRoot;
    ctx = await createTestDb();
    app = await createTestApp(ctx);
    petId = (await insertPet(ctx.db, { name: 'Papers' })).id;
  });

  after(async () => {
    await app.close();
    await destroyTestDb(ctx);
    process.env.MEDIA_PATH = previous.media;
    process.env.MEDIA_TEMP_PATH = previous.temp;
    await rm(mediaRoot, { recursive: true, force: true });
    await rm(tempRoot, { recursive: true, force: true });
  });

  async function hold(): Promise<string> {
    const boundary = 'attach-boundary';
    const res = await app.inject({
      method: 'POST',
      url: '/api/uploads',
      payload: Buffer.concat([
        Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="slip.pdf"\r\nContent-Type: application/pdf\r\n\r\n`,
        ),
        PDF,
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ]),
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
    });
    return res.json<PostUploadResponseDTO>().upload_id;
  }

  async function attachments(eventId: number) {
    const res = await app.inject({
      method: 'GET',
      url: `/api/events/${eventId}/media`,
    });
    return res.json<GetEventMediaResponseDTO>();
  }

  async function meal() {
    return insertFoodIntakeEvent(ctx.db, {
      pet_id: petId,
      amount: 20,
      food_type: 'dry',
    });
  }

  const put = (eventId: number, body: unknown) =>
    app.inject({
      method: 'PUT',
      url: `/api/events/${eventId}/attachments`,
      payload: { attachments: body },
    });

  it('attaches held uploads to an event it creates', async () => {
    const uploadId = await hold();
    const res = await app.inject({
      method: 'POST',
      url: '/api/events',
      payload: {
        pet_id: petId,
        device_id: null,
        parent_event_id: null,
        human_verified: true,
        data: { type: 'weight_measurement', weight: 4300 },
        attachments: [{ upload_id: uploadId, title: ' Weigh-in slip ' }],
      },
    });
    assert.equal(res.statusCode, 200);

    const [attached] = await attachments(res.json<GetEventDTO>().id);
    assert.deepEqual(
      [attached.relation, attached.description, attached.mime_type],
      ['attachment', 'Weigh-in slip', 'application/pdf'],
    );
    assert.ok(existsSync(join(mediaRoot, attached.file_path)));
    assert.equal(await readStagedUpload(uploadId), undefined);
  });

  it('keeps, retitles, adds and removes in one save', async () => {
    const event = await meal();
    await put(event.id, [
      { upload_id: await hold() },
      { upload_id: await hold() },
    ]);
    const [first, second] = await attachments(event.id);

    const res = await put(event.id, [
      { media_id: first.id, title: 'Discharge notes' },
      { upload_id: await hold(), title: 'Urinalysis' },
    ]);
    assert.equal(res.statusCode, 200);

    const titles = res
      .json<GetEventMediaResponseDTO>()
      .map((m) => m.description);
    assert.deepEqual(titles, ['Discharge notes', 'Urinalysis']);
    assert.equal(existsSync(join(mediaRoot, second.file_path)), false);
  });

  it('never touches media a device linked', async () => {
    const event = await meal();
    const name = `still-${event.id}.jpg`;
    await writeFile(join(mediaRoot, name), 'jpeg');
    const now = Math.floor(Date.now() / 1000);
    const media = await ctx.db
      .insertInto('media')
      .values({
        file_path: name,
        mime_type: 'image/jpeg',
        file_size: 4,
        description: null,
        metadata: {},
        created_at: now,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await ctx.db
      .insertInto('media_link')
      .values({
        media_id: media.id,
        entity_type: 'event',
        entity_id: String(event.id),
        relation: 'snapshot',
        created_at: now,
      })
      .execute();

    await put(event.id, []);
    const left = await attachments(event.id);
    assert.deepEqual(
      left.map((m) => m.relation),
      ['snapshot'],
    );
  });

  it('changes nothing when one item is refused, and keeps the upload to retry', async () => {
    const event = await meal();
    const uploadId = await hold();

    const res = await put(event.id, [
      { upload_id: uploadId },
      { media_id: 999_999 },
    ]);
    assert.equal(res.statusCode, 400);
    assert.deepEqual(await attachments(event.id), []);
    assert.ok(await readStagedUpload(uploadId));
  });

  it('refuses an upload that is no longer held', async () => {
    const event = await meal();
    const res = await put(event.id, [
      { upload_id: '00000000-0000-4000-8000-000000000000' },
    ]);
    assert.equal(res.statusCode, 400);
  });

  it('refuses an upload whose record was cut short', async () => {
    const uploadId = await hold();
    await writeFile(join(tempRoot, 'uploads', `${uploadId}.json`), '{"id":');
    const event = await meal();
    const res = await put(event.id, [{ upload_id: uploadId }]);
    assert.equal(res.statusCode, 400);
  });

  it('answers 404 for an event that does not exist', async () => {
    const res = await put(999_999, []);
    assert.equal(res.statusCode, 404);
  });
});
