import fs from 'node:fs/promises';
import path from 'node:path';
import { sql, type Kysely, type SqlBool } from 'kysely';
import type { GetPetResponseDTO } from 'shared';
import type { Database } from '../../database/index.ts';
import { formatBirthDate } from '../../helpers/birthDate.ts';
import { getMediaPath } from '../../mediaPaths.ts';
import {
  isProfileClosed,
  presenceAt,
  type PresenceRecord,
} from '../events/petPresence.ts';

/**
 * The absolute path of a media file, or undefined when the row points at a file
 * that is gone (deleted, or a media folder out of sync). Whatever reads or
 * advertises a stored file asks here first, so an orphaned row never surfaces.
 */
export async function existingMediaFile(
  filePath: string | null | undefined,
): Promise<string | undefined> {
  if (!filePath) return undefined;
  const absolutePath = path.join(getMediaPath(), filePath);
  try {
    await fs.access(absolutePath);
  } catch {
    return undefined;
  }
  return absolutePath;
}

/**
 * The `/api/media/` URL of a file `existingMediaFile` accepts. A new avatar
 * reuses the old one's path, so the URL carries the file's write time; without
 * it a page that already drew the old photo keeps showing it.
 */
export async function avatarUrlForFilePath(
  filePath: string | null | undefined,
): Promise<string | undefined> {
  const absolutePath = await existingMediaFile(filePath);
  if (!absolutePath) return undefined;
  const { mtimeMs } = await fs.stat(absolutePath);
  return `api/media/${filePath}?v=${Math.floor(mtimeMs)}`;
}

function presenceResponse(
  record: PresenceRecord | undefined,
): Pick<GetPetResponseDTO, 'presence' | 'closed_at'> {
  if (!record) return { presence: null, closed_at: null };
  const { state, context } = record.data;
  return {
    presence: context ? { state, context } : { state },
    closed_at: isProfileClosed(record.data)
      ? record.timestamp.toISOString()
      : null,
  };
}

/** Pet rows with their avatar's media row joined on; all of them when `ids` is omitted. */
export async function loadPetRows(
  db: Kysely<Database>,
  ids?: readonly number[],
) {
  if (ids?.length === 0) return [];
  let query = db
    .selectFrom('pet')
    .leftJoin('media_link', (join) =>
      join
        .on('media_link.entity_type', '=', sql.lit('pet'))
        .on('media_link.relation', '=', sql.lit('avatar'))
        .on(sql<SqlBool>`CAST(pet.id AS TEXT) = media_link.entity_id`),
    )
    .leftJoin('media', 'media.id', 'media_link.media_id')
    .select([
      'pet.id as id',
      'pet.name as name',
      'pet.breed as breed',
      'pet.birth_date as birth_date',
      'pet.microchip as microchip',
      'pet.sex as sex',
      'pet.altered as altered',
      'media.file_path as avatar_file_path',
    ]);
  if (ids) query = query.where('pet.id', 'in', [...ids]);
  return query.execute();
}

/** A row of `loadPetRows`. */
export type PetRow = Awaited<ReturnType<typeof loadPetRows>>[number];

/** Pets with their avatar and current presence; every pet route answers with this. */
export async function loadPets(
  db: Kysely<Database>,
  ids?: readonly number[],
): Promise<GetPetResponseDTO[]> {
  const rows = await loadPetRows(db, ids);

  const presenceByPet = await presenceAt(
    db,
    rows.map((row) => row.id),
  );
  return Promise.all(
    rows.map(async (row) => ({
      id: row.id,
      name: row.name,
      breed: row.breed,
      birth_date: formatBirthDate(row.birth_date),
      microchip: row.microchip,
      sex: row.sex,
      altered: row.altered,
      avatar_url: await avatarUrlForFilePath(row.avatar_file_path),
      ...presenceResponse(presenceByPet.get(row.id)),
    })),
  );
}
