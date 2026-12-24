import { mkdirSync } from 'fs';
import { dirname, resolve } from 'path';
import { fileURLToPath } from 'url';
import SQLite from 'better-sqlite3';
import { Kysely, SqliteDialect } from 'kysely';
import { SerializePlugin } from 'kysely-plugin-serialize';

import type { PetTable } from './types/PetTable.ts';
import type { EventTable } from './types/EventTable.ts';
import type { EventVerdictTable } from './types/EventVerdictTable.ts';
import type { DeviceTable } from './types/DeviceTable.ts';
import type { MediaTable } from './types/MediaTable.ts';
import type { MediaLinkTable } from './types/MediaLinkTable.ts';
import type { ProviderAccountTable } from './types/ProviderAccountTable.ts';
import type { DeviceCameraTable } from './types/DeviceCameraTable.ts';
import type { DeviceRecognitionTable } from './types/DeviceRecognitionTable.ts';
import type { DevicePetLinkTable } from './types/DevicePetLinkTable.ts';
import type { FoodTable } from './types/FoodTable.ts';
import type { AppSettingTable } from './types/AppSettingTable.ts';

export interface Database {
  pet: PetTable;
  event: EventTable;
  event_verdict: EventVerdictTable;
  device: DeviceTable;
  media: MediaTable;
  media_link: MediaLinkTable;
  provider_account: ProviderAccountTable;
  device_camera: DeviceCameraTable;
  device_recognition: DeviceRecognitionTable;
  device_pet_link: DevicePetLinkTable;
  food: FoodTable;
  app_setting: AppSettingTable;
}

/** `SQLITE_PATH`, or `<repo>/data/database.sqlite`. */
export function getDbPath(): string {
  const dir = dirname(fileURLToPath(import.meta.url));
  return (
    process.env.SQLITE_PATH ??
    resolve(dir, '..', '..', '..', '..', 'data', 'database.sqlite')
  );
}

export function createDb(path?: string): Kysely<Database> {
  const dbPath = path ?? getDbPath();
  // A fresh clone has no data directory, and SQLite creates the file but never its folder.
  if (dbPath !== ':memory:') mkdirSync(dirname(dbPath), { recursive: true });
  return new Kysely<Database>({
    dialect: new SqliteDialect({
      database: new SQLite(dbPath, { readonly: false, fileMustExist: false }),
    }),
    plugins: [new SerializePlugin()],
  });
}

let _db: Kysely<Database> | undefined;

/** Lazy singleton for scripts (seed, backup, migrate CLI). */
export function getDb(): Kysely<Database> {
  return (_db ??= createDb());
}
