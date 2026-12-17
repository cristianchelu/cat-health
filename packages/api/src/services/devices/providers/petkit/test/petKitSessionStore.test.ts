import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';

import { parseWithSchema, PetKitRuntimeStateSchema } from 'shared';

import { insertProviderAccount } from '../../../../../../test/helpers/fixtures.ts';
import {
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../../../../../../test/helpers/testDb.ts';
import { PetKitClient } from '../../../../../lib/petkit/client/PetKitClient.ts';
import { PetKitSessionStore } from '../PetKitSessionStore.ts';

const CONFIG = { username: 'cat@example.com', password: 'secret' };

/** A client restored from a session that is still valid, so it never calls out. */
function restoredClient(): PetKitClient {
  return new PetKitClient({
    ...CONFIG,
    region: 'de',
    apiBaseUrl: 'https://api.eu-pet.com/latest/',
    fetchImpl: async () => assert.fail('a restored session needs no request'),
    session: {
      id: 'session-token',
      userId: 'user-1',
      expiresIn: 86_400,
      region: 'de',
      createdAt: new Date().toISOString(),
    },
  });
}

describe('PetKitSessionStore', () => {
  let ctx: TestDbContext;
  let accountId: number;

  beforeEach(async () => {
    ctx = await createTestDb();
    accountId = (
      await insertProviderAccount(ctx.db, {
        provider: 'petkit',
        name: 'Home',
        config: CONFIG,
      })
    ).id;
  });

  afterEach(async () => {
    await destroyTestDb(ctx);
  });

  const storedAccount = async () => {
    const row = await ctx.db
      .selectFrom('provider_account')
      .select(['config', 'runtime_state'])
      .where('id', '=', accountId)
      .executeTakeFirstOrThrow();
    return {
      config: row.config,
      runtime: parseWithSchema(PetKitRuntimeStateSchema, row.runtime_state),
    };
  };

  const store = (clientOverride?: PetKitClient) =>
    new PetKitSessionStore({
      db: ctx.db,
      accountId,
      config: CONFIG,
      runtimeState: {},
      clientOverride,
    });

  /** A store built from the account row as it is now stored, as after a restart. */
  const reopened = async () => {
    const row = await ctx.db
      .selectFrom('provider_account')
      .select(['config', 'runtime_state'])
      .where('id', '=', accountId)
      .executeTakeFirstOrThrow();
    return new PetKitSessionStore({
      db: ctx.db,
      accountId,
      config: row.config,
      runtimeState: row.runtime_state,
    });
  };

  it('leaves the config as the user saved it', async () => {
    await store(restoredClient()).ensureClient();

    assert.deepEqual((await storedAccount()).config, CONFIG);
  });

  it('restores the session after a restart without logging in again', async (t) => {
    await store(restoredClient()).ensureClient();
    t.mock.method(globalThis, 'fetch', async () =>
      assert.fail('a restored session needs no request'),
    );

    const client = await (await reopened()).ensureClient();

    assert.equal(client.getSession()?.id, 'session-token');
  });

  it('keeps ingest cursors across a restart', async () => {
    await store().persistCursor('litter', '501', 1_750_000_000);

    const sync = (await reopened()).getSync();

    assert.equal(sync?.litter_cursors?.['501'], 1_750_000_000);
  });

  it('writes nothing once retired', async () => {
    const retired = store();
    retired.retire();

    await retired.persistCursor('litter', '501', 1);

    const { runtime } = await storedAccount();
    assert.equal(runtime?.sync, undefined);
  });
});
