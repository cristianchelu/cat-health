import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, utimes } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { FastifyInstance } from 'fastify';
import sharp from 'sharp';
import { ATTACHMENT_MAX_BYTES, type PostUploadResponseDTO } from 'shared';

import { readStagedUpload } from '../../src/services/media/stagedUploads.ts';
import {
  pruneTempFiles,
  STAGED_UPLOAD_MAX_AGE_MS,
} from '../../src/services/media/tempFiles.ts';
import {
  createTestApp,
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../helpers/testDb.ts';

/** A one-file multipart body, built by hand because `inject` takes bytes. */
function upload(file: Buffer, contentType: string) {
  const boundary = 'upload-test-boundary';
  const head = Buffer.from(
    `--${boundary}\r\n` +
      'Content-Disposition: form-data; name="file"; filename="file"\r\n' +
      `Content-Type: ${contentType}\r\n\r\n`,
  );
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
  return {
    method: 'POST' as const,
    url: '/api/uploads',
    payload: Buffer.concat([head, file, tail]),
    headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
  };
}

describe('staged uploads', () => {
  let ctx: TestDbContext;
  let app: FastifyInstance;
  let tempRoot: string;
  const previousTempPath = process.env.MEDIA_TEMP_PATH;

  before(async () => {
    tempRoot = await mkdtemp(join(tmpdir(), 'cat-health-uploads-'));
    process.env.MEDIA_TEMP_PATH = tempRoot;
    ctx = await createTestDb();
    app = await createTestApp(ctx);
  });

  after(async () => {
    await app.close();
    await destroyTestDb(ctx);
    process.env.MEDIA_TEMP_PATH = previousTempPath;
    await rm(tempRoot, { recursive: true, force: true });
  });

  it('holds a photo without the GPS position it was taken at', async () => {
    const photo = await sharp({
      create: { width: 40, height: 30, channels: 3, background: '#a05030' },
    })
      .jpeg()
      .withExif({ IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '44/1 26/1 0/1' } })
      .toBuffer();
    assert.ok((await sharp(photo).metadata()).exif);

    const res = await app.inject(upload(photo, 'image/jpeg'));
    assert.equal(res.statusCode, 200);
    const staged = await readStagedUpload(
      res.json<PostUploadResponseDTO>().upload_id,
    );
    assert.ok(staged);
    assert.equal((await sharp(staged.path).metadata()).exif, undefined);
  });

  it('turns a photo upright and scales a large one down', async () => {
    const portrait = await sharp({
      create: { width: 4000, height: 2000, channels: 3, background: '#203040' },
    })
      .jpeg()
      .withMetadata({ orientation: 6 })
      .toBuffer();

    const res = await app.inject(upload(portrait, 'image/jpeg'));
    const body = res.json<PostUploadResponseDTO>();
    assert.deepEqual([body.width, body.height], [1500, 3000]);
  });

  it('keeps a PDF as it is', async () => {
    const pdf = Buffer.from('%PDF-1.4\n% a slip\n%%EOF\n');
    const res = await app.inject(upload(pdf, 'application/pdf'));
    const staged = await readStagedUpload(
      res.json<PostUploadResponseDTO>().upload_id,
    );
    assert.ok(staged);
    assert.deepEqual(await readFile(staged.path), pdf);
  });

  it('refuses a file that only claims to be a PDF', async () => {
    const res = await app.inject(
      upload(Buffer.from('<html>'), 'application/pdf'),
    );
    assert.equal(res.statusCode, 415);
  });

  it('refuses a type attachments may not be', async () => {
    const res = await app.inject(
      upload(Buffer.from('<svg/>'), 'image/svg+xml'),
    );
    assert.equal(res.statusCode, 415);
  });

  it('refuses a file over the size limit', async () => {
    const res = await app.inject(
      upload(Buffer.alloc(ATTACHMENT_MAX_BYTES + 1), 'application/pdf'),
    );
    assert.equal(res.statusCode, 413);
  });

  it('prunes a held file nobody claimed within a day', async () => {
    const pdf = Buffer.from('%PDF-1.4\n%%EOF\n');
    const { upload_id } = (
      await app.inject(upload(pdf, 'application/pdf'))
    ).json<PostUploadResponseDTO>();
    const staged = await readStagedUpload(upload_id);
    assert.ok(staged);
    const old = new Date(Date.now() - STAGED_UPLOAD_MAX_AGE_MS - 60_000);
    await utimes(staged.path, old, old);
    await utimes(join(tempRoot, 'uploads', `${upload_id}.json`), old, old);

    await pruneTempFiles();
    assert.equal(await readStagedUpload(upload_id), undefined);
  });
});
