import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';

import { EventBus } from '../../src/services/devices/EventBus.ts';
import { recordExternalDeviceEvent } from '../../src/services/events/recordDeviceEvent.ts';
import type { FoodServedEventData } from '../../src/domain/events.ts';
import { insertDevice, insertProviderAccount } from '../helpers/fixtures.ts';
import {
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../helpers/testDb.ts';

const SERVING: FoodServedEventData = {
  type: 'food_served',
  food_type: 'dry',
  amount: 63,
};

describe('recordExternalDeviceEvent', () => {
  const contexts: TestDbContext[] = [];

  afterEach(async () => {
    while (contexts.length) {
      const ctx = contexts.pop();
      if (ctx) await destroyTestDb(ctx);
    }
  });

  const setup = async () => {
    const ctx = await createTestDb();
    contexts.push(ctx);
    const account = await insertProviderAccount(ctx.db, {
      provider: 'surepet',
    });
    const device = (external_id: string) =>
      insertDevice(ctx.db, {
        provider_account_id: account.id,
        external_id,
        type: 'feeder',
      });
    const eventBus = new EventBus();
    const published: unknown[] = [];
    eventBus.subscribe('device.event', (event) => published.push(event));
    const record = (deviceId: number, externalId: string) =>
      recordExternalDeviceEvent(
        { db: ctx.db, eventBus },
        {
          deviceId,
          data: SERVING,
          external_id: externalId,
          provider_data: { provider: 'surepet', timeline_entry_id: 999 },
        },
      );
    return { ctx, device, record, published };
  };

  it('stores a source record once per device', async () => {
    const { ctx, device, record } = await setup();
    const feeder = await device('50002');

    const first = await record(feeder.id, 'served-1');
    const second = await record(feeder.id, 'served-1');

    assert.equal(typeof first, 'number');
    assert.equal(second, null);
    const rows = await ctx.db
      .selectFrom('event')
      .select('id')
      .where('device_id', '=', feeder.id)
      .execute();
    assert.equal(rows.length, 1);
  });

  it('publishes only the write that stored the record', async () => {
    const { device, record, published } = await setup();
    const feeder = await device('50002');

    await record(feeder.id, 'served-1');
    await record(feeder.id, 'served-1');

    assert.equal(published.length, 1);
  });

  it('treats the same key on another device as its own record', async () => {
    const { device, record } = await setup();
    const left = await device('50002');
    const right = await device('50003');

    await record(left.id, 'served-1');

    assert.equal(typeof (await record(right.id, 'served-1')), 'number');
  });
});
