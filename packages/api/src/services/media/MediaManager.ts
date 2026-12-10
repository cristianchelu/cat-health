import fs from 'fs/promises';
import path from 'path';
import crypto from 'crypto';
import type { Kysely } from 'kysely';
import type { Database } from '../../database/index.ts';
import type { MediaMetadata } from '../../database/types/MediaTable.ts';
import { getMediaPath, getMediaTempPath } from '../../mediaPaths.ts';
import { errorCode } from '../../helpers/errorCode.ts';

export interface PendingMedia {
  path: string;
  metadata: MediaMetadata;
  cleanup: () => Promise<void>;
}

export interface PersistMediaOptions {
  metadata?: MediaMetadata;
  mimeType?: string;
  /** A title for the file, shown where it is listed. */
  description?: string | null;
  /** The transaction to record it in; the manager's own connection otherwise. */
  db?: Kysely<Database>;
  /** Copy rather than move, so the pending file survives a rolled-back transaction. */
  copy?: boolean;
}

export class MediaManager {
  private db: Kysely<Database>;
  private tempDir: string;
  private mediaDir: string;

  constructor(db: Kysely<Database>) {
    this.db = db;
    this.mediaDir = getMediaPath();
    this.tempDir = getMediaTempPath();
  }

  async initialize() {
    await fs.mkdir(this.tempDir, { recursive: true });
    await fs.mkdir(this.mediaDir, { recursive: true });
  }

  async createPendingMedia(
    extension: string,
    metadata: MediaMetadata,
  ): Promise<PendingMedia> {
    const id = crypto.randomUUID();
    const filename = `${id}.${extension}`;
    const filePath = path.join(this.tempDir, filename);

    return {
      path: filePath,
      metadata,
      cleanup: async () => {
        try {
          await fs.unlink(filePath);
        } catch (err) {
          // Ignore if file doesn't exist
          if (errorCode(err) !== 'ENOENT') {
            console.error(`Failed to cleanup temp file ${filePath}:`, err);
          }
        }
      },
    };
  }

  /**
   * Moves a staged file into the media tree and records it, through `db` so a
   * caller can do it inside its own transaction. Should that transaction fail,
   * the caller removes the moved file with `unlinkPersistedFile`.
   */
  async persistMedia(pendingPath: string, options: PersistMediaOptions = {}) {
    const now = new Date();
    const year = now.getFullYear().toString();
    const month = (now.getMonth() + 1).toString().padStart(2, '0');
    const day = now.getDate().toString().padStart(2, '0');
    const ext = path.extname(pendingPath);

    const relativeDir = path.join(year, month, day);
    const fullDir = path.join(this.mediaDir, relativeDir);
    await fs.mkdir(fullDir, { recursive: true });

    const filename = `${crypto.randomUUID()}${ext}`;
    // Relative to the media root, so the rows survive MEDIA_PATH moving.
    const relativePath = path.join(relativeDir, filename);
    const fullPath = path.join(fullDir, filename);

    if (options.copy) await fs.copyFile(pendingPath, fullPath);
    else await fs.rename(pendingPath, fullPath);
    const stats = await fs.stat(fullPath);

    try {
      return await (options.db ?? this.db)
        .insertInto('media')
        .values({
          file_path: relativePath,
          mime_type: options.mimeType ?? 'application/octet-stream',
          file_size: stats.size,
          metadata: options.metadata ?? {},
          created_at: Math.floor(now.getTime() / 1000),
          description: options.description ?? null,
        })
        .returningAll()
        .executeTakeFirstOrThrow();
    } catch (error) {
      await this.unlinkPersistedFile(relativePath);
      throw error;
    }
  }

  async linkMediaToEvent(
    mediaId: number,
    eventId: number,
    relation?: string,
    db: Kysely<Database> = this.db,
  ) {
    await db
      .insertInto('media_link')
      .values({
        media_id: mediaId,
        entity_type: 'event',
        entity_id: eventId.toString(),
        relation: relation || null,
        created_at: Math.floor(Date.now() / 1000),
      })
      .execute();
  }

  /**
   * Remove a persisted media file from disk by its relative path (as stored in media.file_path).
   * Ignores ENOENT. Logs other errors.
   */
  async unlinkPersistedFile(relativePath: string): Promise<void> {
    try {
      await fs.unlink(path.join(this.mediaDir, relativePath));
    } catch (err) {
      if (errorCode(err) !== 'ENOENT') {
        console.error(`Failed to unlink media file ${relativePath}:`, err);
      }
    }
  }
}
