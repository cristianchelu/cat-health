import fs from 'node:fs/promises';
import path from 'node:path';
import { sql, type Kysely } from 'kysely';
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
 * Advertise avatar_url only when the media row points at a file that exists.
 * Orphaned DB rows (file deleted / media folder out of sync) must not produce
 * a URL that 404s via `/api/media/`.
 */
export async function avatarUrlForFilePath(
  filePath: string | null | undefined,
): Promise<string | undefined> {
  if (!filePath) return undefined;
  try {
    await fs.access(path.join(getMediaPath(), filePath));
  } catch {
    return undefined;
  }
  return `api/media/${filePath}`;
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

/** Pets with their avatar and current presence; every pet route answers with this. */
export async function loadPets(
  db: Kysely<Database>,
  ids?: readonly number[],
): Promise<GetPetResponseDTO[]> {
  if (ids?.length === 0) return [];
  let query = db
    .selectFrom('pet')
    .leftJoin('media_link', (join) =>
      join
        .on('media_link.entity_type', '=', sql.lit('pet'))
        .on('media_link.relation', '=', sql.lit('avatar'))
        .on(sql`CAST(pet.id AS TEXT) = media_link.entity_id`),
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
  const rows = await query.execute();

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
