import type { Kysely } from 'kysely';

import type { Database } from '../../database/index.ts';

export interface EventMediaRelease {
  eventIds: readonly number[];
  /** Only these media; every medium linked to the events when left out. */
  mediaIds?: readonly number[];
  /** Only links of this relation; every relation when left out. */
  relation?: string;
}

/**
 * Drops the matching event links and deletes the media no other link still
 * holds, returning their files to unlink once the transaction has committed.
 * `media_link` has no foreign key to the event, so this is the only place an
 * event's media are let go.
 */
export async function releaseEventMedia(
  trx: Kysely<Database>,
  release: EventMediaRelease,
): Promise<string[]> {
  if (release.eventIds.length === 0) return [];
  if (release.mediaIds?.length === 0) return [];

  let links = trx
    .selectFrom('media_link')
    .select(['id', 'media_id'])
    .where('entity_type', '=', 'event')
    .where('entity_id', 'in', release.eventIds.map(String));
  if (release.mediaIds) links = links.where('media_id', 'in', release.mediaIds);
  if (release.relation) links = links.where('relation', '=', release.relation);
  const released = await links.execute();
  if (released.length === 0) return [];

  await trx
    .deleteFrom('media_link')
    .where(
      'id',
      'in',
      released.map((link) => link.id),
    )
    .execute();

  const mediaIds = [...new Set(released.map((link) => link.media_id))];
  const stillLinked = new Set(
    (
      await trx
        .selectFrom('media_link')
        .select('media_id')
        .where('media_id', 'in', mediaIds)
        .execute()
    ).map((link) => link.media_id),
  );
  const orphaned = mediaIds.filter((id) => !stillLinked.has(id));
  if (orphaned.length === 0) return [];

  const files = await trx
    .deleteFrom('media')
    .where('id', 'in', orphaned)
    .returning('file_path')
    .execute();
  return files.map((file) => file.file_path);
}
