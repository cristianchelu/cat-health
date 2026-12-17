import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';

import { createDb } from '../../src/database/index.ts';
import { migrateToLatest } from '../../src/database/migrate.ts';

describe('a database path whose directory does not exist yet', () => {
  let tmpDir: string;

  before(async () => {
    tmpDir = await mkdtemp(join(tmpdir(), 'cat-health-fresh-db-'));
  });

  after(async () => {
    await rm(tmpDir, { recursive: true, force: true });
  });

  it('opens, migrates and serves queries', async () => {
    const db = createDb(join(tmpDir, 'not', 'there', 'database.sqlite'));
    try {
      await migrateToLatest(db);

      const pets = await db.selectFrom('pet').selectAll().execute();

      assert.deepEqual(pets, []);
    } finally {
      await db.destroy();
    }
  });
});
