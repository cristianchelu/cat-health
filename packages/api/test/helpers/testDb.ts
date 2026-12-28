import { rmSync } from 'node:fs';
import { copyFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';

import { buildApp, type BuildAppOptions } from '../../src/app.ts';
import { createDb, type Database } from '../../src/database/index.ts';
import { migrateToLatest } from '../../src/database/migrate.ts';
import * as softDelete from '../../src/database/migrations/202612291300_event_soft_delete.ts';

export interface TestDbContext {
  db: Kysely<Database>;
  dbPath: string;
  tmpDir: string;
}

let migratedTemplate: Promise<string> | undefined;

/** Runs the migrations once per test process; every test database is a copy. */
function migratedTemplatePath(): Promise<string> {
  migratedTemplate ??= (async () => {
    const tmpDir = await mkdtemp(join(tmpdir(), 'cat-health-template-'));
    process.once('exit', () =>
      rmSync(tmpDir, { recursive: true, force: true }),
    );
    const templatePath = join(tmpDir, 'template.sqlite');
    const db = createDb(templatePath);
    await migrateToLatest(db);
    await db.destroy();
    return templatePath;
  })();
  return migratedTemplate;
}

export async function createTestDb(): Promise<TestDbContext> {
  const [templatePath, tmpDir] = await Promise.all([
    migratedTemplatePath(),
    mkdtemp(join(tmpdir(), 'cat-health-test-')),
  ]);
  const dbPath = join(tmpDir, 'test.sqlite');
  await copyFile(templatePath, dbPath);
  const db = createDb(dbPath);
  return { db, dbPath, tmpDir };
}

/**
 * Runs `work` while `event` is a table, as every migration before soft deletes
 * knew it, for tests that take one of those down and up again.
 */
export async function withEventTable(
  db: Kysely<Database>,
  work: () => Promise<void>,
): Promise<void> {
  await softDelete.down(db);
  await work();
  await softDelete.up(db);
}

export async function destroyTestDb(ctx: TestDbContext): Promise<void> {
  await ctx.db.destroy();
  await rm(ctx.tmpDir, { recursive: true, force: true });
}

export type CreateTestAppOptions = Omit<BuildAppOptions, 'db'>;

export async function createTestApp(
  ctx: TestDbContext,
  options: CreateTestAppOptions = {},
): Promise<FastifyInstance> {
  return buildApp({
    db: ctx.db,
    logger: false,
    ...options,
  });
}
