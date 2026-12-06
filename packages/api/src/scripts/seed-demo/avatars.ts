import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import type { Kysely } from 'kysely';
import sharp from 'sharp';

import type { Database } from '../../database/index.ts';
import { getMediaPath } from '../../mediaPaths.ts';
import type { SeedPetDef } from './scenario.ts';

/** The demo cats' portraits, kept beside the seed so it runs offline. */
const AVATAR_DIR = fileURLToPath(new URL('./avatars/', import.meta.url));

async function attachPetAvatar(
  db: Kysely<Database>,
  petId: number,
  webp: Buffer,
): Promise<void> {
  const { width, height } = await sharp(webp).metadata();
  const petDir = path.join(getMediaPath(), 'pets', String(petId));
  await fs.mkdir(petDir, { recursive: true });

  const avatarFilename = 'avatar_256.webp';
  await fs.writeFile(path.join(petDir, avatarFilename), webp);

  const relFilePath = path.join('pets', String(petId), avatarFilename);
  const now = Math.floor(Date.now() / 1000);

  const mediaRow = await db
    .insertInto('media')
    .values({
      file_path: relFilePath,
      mime_type: 'image/webp',
      file_size: webp.length,
      description: 'Pet avatar',
      metadata: { width, height, source: 'seed-demo' },
      created_at: now,
    })
    .returning('id')
    .executeTakeFirstOrThrow();

  await db
    .insertInto('media_link')
    .values({
      media_id: mediaRow.id,
      entity_type: 'pet',
      entity_id: String(petId),
      relation: 'avatar',
      created_at: now,
    })
    .execute();
}

/** Gives each demo pet the portrait its definition names. */
export async function seedPetAvatars(
  db: Kysely<Database>,
  pets: readonly SeedPetDef[],
  petIds: ReadonlyMap<SeedPetDef['key'], number>,
): Promise<number> {
  let count = 0;
  for (const pet of pets) {
    const petId = petIds.get(pet.key);
    if (petId == null) continue;
    const webp = await fs.readFile(path.join(AVATAR_DIR, pet.avatar));
    await attachPetAvatar(db, petId, webp);
    count += 1;
  }
  return count;
}
