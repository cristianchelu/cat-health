import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';

import { createDb } from '../../src/database/index.ts';
import { migrateToLatest, resetDatabase } from '../../src/database/migrate.ts';

describe('resetting a database', () => {
  let tmpDir: string;
  let dbPath: string;

  before(async () => {
    tmpDir = await mkdtemp(join(tmpdir(), 'cat-health-reset-db-'));
    dbPath = join(tmpDir, 'database.sqlite');
    const db = createDb(dbPath);
    try {
      await migrateToLatest(db);
      await db
        .insertInto('pet')
        .values({ name: 'Biscuit', breed: 'Tabby', birth_date: null })
        .execute();
    } finally {
      await db.destroy();
    }
  });

  after(async () => {
    await rm(tmpDir, { recursive: true, force: true });
  });

  it('leaves an empty, migrated database at the same path', async () => {
    await resetDatabase(dbPath);

    const db = createDb(dbPath);
    try {
      const pets = await db.selectFrom('pet').selectAll().execute();

      assert.deepEqual(pets, []);
    } finally {
      await db.destroy();
    }
  });
});
