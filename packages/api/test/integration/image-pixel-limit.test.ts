import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { FastifyInstance, InjectOptions } from 'fastify';
import sharp from 'sharp';

import { insertPet } from '../helpers/fixtures.ts';
import {
  createTestApp,
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../helpers/testDb.ts';

function multipart(url: string, field: string, file: Buffer): InjectOptions {
  const boundary = 'pixel-limit-boundary';
  const head = Buffer.from(
    `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="${field}"; filename="big.png"\r\n` +
      'Content-Type: image/png\r\n\r\n',
  );
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
  return {
    method: 'POST',
    url,
    payload: Buffer.concat([head, file, tail]),
    headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
  };
}

describe('image pixel limit', () => {
  let ctx: TestDbContext;
  let app: FastifyInstance;
  let root: string;
  // A flat PNG compresses to a few hundred kilobytes, well inside both byte
  // limits, and decodes to 56 megapixels.
  let bomb: Buffer;
  const previous = {
    media: process.env.MEDIA_PATH,
    temp: process.env.MEDIA_TEMP_PATH,
  };

  before(async () => {
    root = await mkdtemp(join(tmpdir(), 'cat-health-pixels-'));
    process.env.MEDIA_PATH = join(root, 'media');
    process.env.MEDIA_TEMP_PATH = join(root, 'temp');
    ctx = await createTestDb();
    app = await createTestApp(ctx);
    bomb = await sharp({
      create: { width: 8000, height: 7000, channels: 3, background: '#000' },
    })
      .png({ compressionLevel: 9 })
      .toBuffer();
  });

  after(async () => {
    await app.close();
    await destroyTestDb(ctx);
    process.env.MEDIA_PATH = previous.media;
    process.env.MEDIA_TEMP_PATH = previous.temp;
    await rm(root, { recursive: true, force: true });
  });

  it('refuses an attachment past the pixel limit', async () => {
    const res = await app.inject(multipart('/api/uploads', 'file', bomb));
    assert.equal(res.statusCode, 413);
  });

  it('refuses an avatar past the pixel limit', async () => {
    const pet = await insertPet(ctx.db, { name: 'Huge' });
    const res = await app.inject(
      multipart(`/api/pets/${pet.id}/avatar`, 'avatar', bomb),
    );
    assert.equal(res.statusCode, 413);
  });
});
