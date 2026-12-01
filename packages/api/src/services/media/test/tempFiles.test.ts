import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import {
  mkdir,
  mkdtemp,
  readdir,
  rm,
  utimes,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';

import { stageUpload } from '../stagedUploads.ts';
import {
  PENDING_MEDIA_MAX_AGE_MS,
  pruneTempFiles,
  removeFilesOlderThan,
} from '../tempFiles.ts';

const HOUR_MS = 60 * 60 * 1000;

/** Backdates a file to a minute past `ageMs`. */
async function age(path: string, ageMs: number): Promise<void> {
  const then = new Date(Date.now() - ageMs - 60_000);
  await utimes(path, then, then);
}

describe('temp files', () => {
  let dir: string;
  const previousTempPath = process.env.MEDIA_TEMP_PATH;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'cat-health-temp-'));
    process.env.MEDIA_TEMP_PATH = dir;
  });

  afterEach(async () => {
    process.env.MEDIA_TEMP_PATH = previousTempPath;
    await rm(dir, { recursive: true, force: true });
  });

  describe('pruneTempFiles', () => {
    it('removes pending media nothing came back for', async () => {
      const pending = join(dir, 'frame.jpg');
      await writeFile(pending, 'jpeg');
      await age(pending, PENDING_MEDIA_MAX_AGE_MS);

      await pruneTempFiles();

      assert.equal(existsSync(pending), false);
    });

    it('keeps a staged upload past the age pending media goes at', async () => {
      const held = await stageUpload(
        Buffer.from('%PDF-1.4\n%%EOF\n'),
        'application/pdf',
      );
      await age(held.path, PENDING_MEDIA_MAX_AGE_MS);

      await pruneTempFiles();

      assert.equal(existsSync(held.path), true);
    });
  });

  describe('removeFilesOlderThan', () => {
    it('counts the files it removes', async () => {
      await writeFile(join(dir, 'frame.jpg'), 'jpeg');
      await age(join(dir, 'frame.jpg'), HOUR_MS);

      assert.equal(await removeFilesOlderThan(dir, HOUR_MS), 1);
    });

    it('keeps a file younger than the age', async () => {
      await writeFile(join(dir, 'frame.jpg'), 'jpeg');

      await removeFilesOlderThan(dir, HOUR_MS);

      assert.deepEqual(await readdir(dir), ['frame.jpg']);
    });

    it('leaves a folder and what is in it alone', async () => {
      await mkdir(join(dir, 'uploads'));
      await writeFile(join(dir, 'uploads', 'held.pdf'), 'pdf');
      await age(join(dir, 'uploads', 'held.pdf'), HOUR_MS);
      await age(join(dir, 'uploads'), HOUR_MS);

      await removeFilesOlderThan(dir, HOUR_MS);

      assert.deepEqual(await readdir(join(dir, 'uploads')), ['held.pdf']);
    });

    it('finds nothing to remove in a folder that does not exist', async () => {
      assert.equal(
        await removeFilesOlderThan(join(dir, 'missing'), HOUR_MS),
        0,
      );
    });
  });
});
