import type { Kysely } from 'kysely';
import {
  ATTACHMENT_RELATION,
  type KeptAttachmentDTO,
  type NewAttachmentDTO,
} from 'shared';

import type { Database } from '../../database/index.ts';
import type { MediaManager } from './MediaManager.ts';
import { releaseEventMedia } from './releaseEventMedia.ts';
import {
  forgetStagedUpload,
  readStagedUpload,
  type StagedUpload,
} from './stagedUploads.ts';

/** An attachment write refused for what it asked; the route lets it reach Fastify's error handler. */
export class AttachmentRefused extends Error {
  readonly statusCode = 400;
}

/**
 * The files an attachment write touched, for after its transaction: copies
 * placed in the media tree to remove again if it rolled back, so the held
 * upload can be tried again; released files and claimed uploads to let go
 * once it committed.
 */
export class AttachmentFiles {
  readonly placed: string[] = [];
  readonly released: string[] = [];
  readonly claimedUploads: StagedUpload[] = [];

  private readonly mediaManager: MediaManager;

  constructor(mediaManager: MediaManager) {
    this.mediaManager = mediaManager;
  }

  async afterCommit(): Promise<void> {
    await Promise.all([
      ...this.released.map((file) =>
        this.mediaManager.unlinkPersistedFile(file),
      ),
      ...this.claimedUploads.map((upload) => forgetStagedUpload(upload)),
    ]);
  }

  async afterRollback(): Promise<void> {
    await Promise.all(
      this.placed.map((file) => this.mediaManager.unlinkPersistedFile(file)),
    );
  }
}

/** Runs `write` in a transaction and settles the files it touched either way. */
export async function withAttachmentFiles<T>(
  db: Kysely<Database>,
  mediaManager: MediaManager,
  write: (trx: Kysely<Database>, files: AttachmentFiles) => Promise<T>,
): Promise<T> {
  const files = new AttachmentFiles(mediaManager);
  let result: T;
  try {
    result = await db.transaction().execute((trx) => write(trx, files));
  } catch (error) {
    await files.afterRollback();
    throw error;
  }
  await files.afterCommit();
  return result;
}

/** Every held upload `items` names, or a refusal naming the first one that is gone. */
export async function heldUploadsFor(
  items: readonly NewAttachmentDTO[],
): Promise<StagedUpload[]> {
  const held = await Promise.all(
    items.map((item) => readStagedUpload(item.upload_id)),
  );
  return held.map((upload) => {
    if (!upload) {
      throw new AttachmentRefused(
        'An attached file is no longer held; pick it again',
      );
    }
    return upload;
  });
}

/** Moves held uploads into the media tree and links them to `eventId` as attachments. */
export async function attachUploads(
  trx: Kysely<Database>,
  files: AttachmentFiles,
  mediaManager: MediaManager,
  eventId: number,
  items: readonly NewAttachmentDTO[],
  held: readonly StagedUpload[],
): Promise<void> {
  for (const [index, upload] of held.entries()) {
    const media = await mediaManager.persistMedia(upload.path, {
      db: trx,
      copy: true,
      mimeType: upload.mimeType,
      description: titleOf(items[index].title),
      metadata: dimensionsOf(upload),
    });
    files.placed.push(media.file_path);
    files.claimedUploads.push(upload);
    await mediaManager.linkMediaToEvent(
      media.id,
      eventId,
      ATTACHMENT_RELATION,
      trx,
    );
  }
}

/**
 * Makes `eventId`'s attachments exactly `desired`: kept ones are retitled,
 * new ones attached, and any left out released. Media a device linked are
 * never touched.
 */
export async function setEventAttachments(
  trx: Kysely<Database>,
  files: AttachmentFiles,
  mediaManager: MediaManager,
  eventId: number,
  desired: readonly (KeptAttachmentDTO | NewAttachmentDTO)[],
): Promise<void> {
  const kept = desired.filter(isKept);
  const added = desired.filter(isNew);

  const current = await trx
    .selectFrom('media_link')
    .innerJoin('media', 'media.id', 'media_link.media_id')
    .select(['media.id', 'media.description'])
    .where('media_link.entity_type', '=', 'event')
    .where('media_link.entity_id', '=', String(eventId))
    .where('media_link.relation', '=', ATTACHMENT_RELATION)
    .execute();
  const currentById = new Map(current.map((media) => [media.id, media]));

  for (const item of kept) {
    if (!currentById.has(item.media_id)) {
      throw new AttachmentRefused(
        `Media ${item.media_id} is not an attachment of this event`,
      );
    }
  }
  const held = await heldUploadsFor(added);

  const keptIds = new Set(kept.map((item) => item.media_id));
  const removed = current
    .filter((media) => !keptIds.has(media.id))
    .map((media) => media.id);
  files.released.push(
    ...(await releaseEventMedia(trx, {
      eventIds: [eventId],
      mediaIds: removed,
      relation: ATTACHMENT_RELATION,
    })),
  );

  for (const item of kept) {
    const title = titleOf(item.title);
    if (currentById.get(item.media_id)?.description === title) continue;
    await trx
      .updateTable('media')
      .set({ description: title })
      .where('id', '=', item.media_id)
      .execute();
  }

  await attachUploads(trx, files, mediaManager, eventId, added, held);
}

function titleOf(title: string | null | undefined): string | null {
  const trimmed = title?.trim();
  return trimmed ? trimmed : null;
}

function dimensionsOf(upload: StagedUpload) {
  if (upload.width === null || upload.height === null) return {};
  return { width: upload.width, height: upload.height };
}

function isKept(
  item: KeptAttachmentDTO | NewAttachmentDTO,
): item is KeptAttachmentDTO {
  return 'media_id' in item;
}

function isNew(
  item: KeptAttachmentDTO | NewAttachmentDTO,
): item is NewAttachmentDTO {
  return 'upload_id' in item;
}
