import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import sharp from 'sharp';

import type { DeviceRecognitionConfigDTO } from 'shared';
import { identifyPetFromMedia } from '../../src/services/recognition/identification.ts';
import { insertPet } from '../helpers/fixtures.ts';
import {
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../helpers/testDb.ts';

describe('inference response bounds', () => {
  let ctx: TestDbContext;
  let inference: Server;
  let baseUrl: string;
  let config: DeviceRecognitionConfigDTO;
  let targetMediaId: number;
  const previousMediaPath = process.env.MEDIA_PATH;

  before(async () => {
    ctx = await createTestDb();
    const mediaRoot = join(ctx.tmpDir, 'media');
    await mkdir(mediaRoot, { recursive: true });
    process.env.MEDIA_PATH = mediaRoot;

    const jpeg = await sharp({
      create: { width: 32, height: 32, channels: 3, background: '#808080' },
    })
      .jpeg()
      .toBuffer();
    await writeFile(join(mediaRoot, 'frame.jpg'), jpeg);
    const insertMedia = () =>
      ctx.db
        .insertInto('media')
        .values({
          file_path: 'frame.jpg',
          mime_type: 'image/jpeg',
          file_size: jpeg.length,
          metadata: {},
          created_at: 0,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
    const reference = await insertMedia();
    targetMediaId = (await insertMedia()).id;
    const pet = await insertPet(ctx.db, { name: 'Mochi' });
    config = {
      model: null,
      prompt_template: '',
      auto_identify: true,
      reference_images: { [String(pet.id)]: [reference.id] },
    };

    // An endpoint that answers with megabytes and never finishes the body.
    inference = createServer((_request, response) => {
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.write(' '.repeat(3_000_000));
    });
    await new Promise<void>((resolve) =>
      inference.listen(0, '127.0.0.1', resolve),
    );
    const address = inference.address();
    if (!address || typeof address === 'string') {
      throw new Error('The inference double has no TCP address');
    }
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  after(async () => {
    process.env.MEDIA_PATH = previousMediaPath;
    inference.closeAllConnections();
    await new Promise((resolve) => inference.close(resolve));
    await destroyTestDb(ctx);
  });

  it(
    'gives up on an answer larger than any verdict',
    { timeout: 10_000 },
    async () => {
      await assert.rejects(
        identifyPetFromMedia(
          ctx.db,
          config,
          { api_key: 'k', base_url: baseUrl },
          targetMediaId,
        ),
        { name: 'ResponseTooLarge' },
      );
    },
  );
});
