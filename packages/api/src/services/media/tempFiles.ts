import fs from 'node:fs/promises';
import path from 'node:path';

import { getMediaTempPath } from '../../mediaPaths.ts';
import { stagedUploadsDir } from './stagedUploads.ts';

/**
 * Longer than any capture or recording fetch holds a pending file. One older
 * than this was abandoned: its process restarted, or its write failed midway.
 */
export const PENDING_MEDIA_MAX_AGE_MS = 60 * 60 * 1000;

/** How long a staged upload waits for the event it was picked for. */
export const STAGED_UPLOAD_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/**
 * Clears the temp folder of what has outlived its use: pending media nothing
 * came back for, and staged uploads no event claimed. A failure is logged and
 * left to the next run, so a caller can fire this and move on.
 */
export async function pruneTempFiles(): Promise<void> {
  try {
    await Promise.all([
      removeFilesOlderThan(getMediaTempPath(), PENDING_MEDIA_MAX_AGE_MS),
      removeFilesOlderThan(stagedUploadsDir(), STAGED_UPLOAD_MAX_AGE_MS),
    ]);
  } catch (error) {
    console.error('Failed to prune temp files:', error);
  }
}

/**
 * Removes the files directly inside `dir` that were last written more than
 * `maxAgeMs` ago, and returns how many went. Folders are left alone. The
 * folder is read as a stream, so its size never has to fit in memory.
 */
export async function removeFilesOlderThan(
  dir: string,
  maxAgeMs: number,
  now: number = Date.now(),
): Promise<number> {
  const entries = await fs.opendir(dir).catch(() => undefined);
  if (!entries) return 0;

  let removed = 0;
  for await (const entry of entries) {
    if (!entry.isFile()) continue;
    const filePath = path.join(dir, entry.name);
    const stats = await fs.stat(filePath).catch(() => undefined);
    if (!stats || now - stats.mtimeMs < maxAgeMs) continue;
    await fs.rm(filePath, { force: true });
    removed += 1;
  }
  return removed;
}
