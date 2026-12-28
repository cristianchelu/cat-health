import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { sql } from 'kysely';

import { createDb } from '../../src/database/index.ts';
import { createMigrator } from '../../src/database/migrate.ts';

describe('event history migration', () => {
  it('keeps every answer and turns a removed weight into an edit', async () => {
    const tmpDir = await mkdtemp(join(tmpdir(), 'cat-health-history-'));
    const db = createDb(join(tmpDir, 'test.sqlite'));
    try {
      const migrator = createMigrator(db);
      const before = await migrator.migrateTo(
        '202612281200_event_parent_timestamp_index',
      );
      assert.equal(before.error, undefined);
      await sql`
        INSERT INTO event (id, timestamp, data) VALUES
          (1, '2026-12-28T10:00:00.000Z',
            '{"type":"litterbox_use","elimination_type":"unknown","duration":60}')
      `.execute(db);
      await sql`
        INSERT INTO event_verdict
          (event_id, source, analyzer, created_at, result)
        VALUES
          (1, 'server', 'mock', '2026-12-28T10:00:00.000Z', '{"candidates":[1]}'),
          (1, 'person', 'manual', '2026-12-28T10:05:00.000Z',
            '{"cat_weight_removed":true}')
      `.execute(db);

      const after = await migrator.migrateToLatest();
      assert.equal(after.error, undefined);

      const lines = await db
        .selectFrom('event_history')
        .select(['source', 'action', 'result'])
        .orderBy('id')
        .execute();
      assert.deepEqual(lines, [
        { source: 'server', action: 'answer', result: { candidates: [1] } },
        {
          source: 'person',
          action: 'edit',
          result: { changes: { cat_weight: null } },
        },
      ]);
    } finally {
      await db.destroy();
      await rm(tmpDir, { recursive: true, force: true });
    }
  });
});
