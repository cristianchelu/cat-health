import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import type { FastifyInstance } from 'fastify';
import { sql } from 'kysely';
import type { GetEventsResponseDTO } from 'shared';

import {
  down,
  up,
} from '../../src/database/migrations/202612161200_event_human_reviewed.ts';
import {
  insertDevice,
  insertPet,
  insertProviderAccount,
} from '../helpers/fixtures.ts';
import {
  createTestApp,
  createTestDb,
  destroyTestDb,
  type TestDbContext,
  withEventTable,
} from '../helpers/testDb.ts';

describe('keeping the review flag only where a person set it', () => {
  let ctx: TestDbContext;
  let app: FastifyInstance;
  const ids: Record<string, number> = {};

  // `createTestDb` has already run the migration, so `down` puts the column
  // back under its old name before the legacy rows go in.
  before(async () => {
    ctx = await createTestDb();
    app = await createTestApp(ctx);
    const pet = await insertPet(ctx.db);
    const esphome = await insertProviderAccount(ctx.db);
    const surepet = await insertProviderAccount(ctx.db, {
      provider: 'surepet',
    });
    const litterbox = await insertDevice(ctx.db, {
      provider_account_id: esphome.id,
      external_id: 'litterbox-1',
    });
    const fountain = await insertDevice(ctx.db, {
      provider_account_id: esphome.id,
      external_id: 'fountain-1',
      type: 'water_fountain',
    });
    const feeder = await insertDevice(ctx.db, {
      provider_account_id: surepet.id,
      external_id: '50002',
      type: 'feeder',
    });
    await withEventTable(ctx.db, async () => {
      await down(ctx.db);

      let minute = 0;
      const legacy = async (
        name: string,
        row: {
          data: object;
          flag: string | number;
          petId?: number;
          attributedBy?: string;
          deviceId?: number;
          parent?: string;
        },
      ) => {
        minute += 1;
        const at = new Date(Date.UTC(2026, 8, 20, 8, minute)).toISOString();
        const inserted = await sql<{ id: number }>`
        INSERT INTO event (
          pet_id, caused_by, attributed_by, device_id, parent_event_id,
          timestamp, recorded_at, data, human_verified
        )
        VALUES (
          ${row.petId ?? null}, ${row.petId != null ? 'pet' : 'unknown'},
          ${row.attributedBy ?? null}, ${row.deviceId ?? null},
          ${row.parent != null ? ids[row.parent] : null},
          ${at}, ${at}, ${JSON.stringify(row.data)}, ${row.flag}
        )
        RETURNING id
      `.execute(ctx.db);
        ids[name] = inserted.rows[0]?.id ?? 0;
      };

      await legacy('loggedMeal', {
        data: { type: 'food_intake', food_type: 'wet', amount: 85 },
        flag: 'true',
        petId: pet.id,
        attributedBy: 'manual',
      });
      await legacy('chipMeal', {
        data: { type: 'food_intake', food_type: 'dry', amount: 12 },
        flag: 'true',
        petId: pet.id,
        attributedBy: 'microchip',
        deviceId: feeder.id,
      });
      await legacy('correctedMeal', {
        data: { type: 'food_intake', food_type: 'dry', amount: 7 },
        flag: 'true',
        petId: pet.id,
        attributedBy: 'manual',
        deviceId: feeder.id,
      });
      await legacy('unknownMeal', {
        data: { type: 'food_intake', food_type: 'dry', amount: 4 },
        flag: 'true',
        deviceId: feeder.id,
      });
      await legacy('mealMoisture', {
        data: { type: 'water_intake', amount: 1, source: 'food' },
        flag: 'true',
        petId: pet.id,
        attributedBy: 'microchip',
        parent: 'chipMeal',
      });
      await legacy('online', {
        data: { type: 'device_connectivity', state: 'online' },
        flag: 'true',
        deviceId: litterbox.id,
      });
      await legacy('disabled', {
        data: { type: 'device_enablement', enabled: false },
        flag: 'true',
        deviceId: feeder.id,
      });
      await legacy('editedVisit', {
        data: {
          type: 'litterbox_use',
          elimination_type: 'urination',
          elimination_weight: 30,
          duration: 60,
        },
        flag: 'true',
        petId: pet.id,
        attributedBy: 'weight',
        deviceId: litterbox.id,
      });
      await legacy('editedWeight', {
        data: { type: 'weight_measurement', weight: 4200 },
        flag: 'true',
        petId: pet.id,
        deviceId: litterbox.id,
        parent: 'editedVisit',
      });
      await legacy('editedDrink', {
        data: { type: 'water_intake', amount: 12, source: 'drinking' },
        flag: 'true',
        petId: pet.id,
        attributedBy: 'recognizer',
        deviceId: fountain.id,
      });
      await legacy('untouchedDrink', {
        data: { type: 'water_intake', amount: 9, source: 'drinking' },
        flag: 'false',
        deviceId: fountain.id,
      });
      await legacy('earlyVisit', {
        data: {
          type: 'litterbox_use',
          elimination_type: 'defecation',
          elimination_weight: 20,
          duration: 50,
        },
        flag: 0,
        petId: pet.id,
        deviceId: litterbox.id,
      });

      await up(ctx.db);
    });
  });

  after(async () => {
    await app.close();
    await destroyTestDb(ctx);
  });

  const listed = async (reviewed: boolean) => {
    const res = await app.inject({
      method: 'GET',
      url: `/api/events?includeChildren=true&human_reviewed=${reviewed}`,
    });
    assert.equal(res.statusCode, 200);
    const byId = new Map(Object.entries(ids).map(([name, id]) => [id, name]));
    return res
      .json<GetEventsResponseDTO>()
      .data.map((event) => byId.get(event.id))
      .sort();
  };

  it('keeps what a person reviewed or entered', async () => {
    assert.deepEqual(await listed(true), [
      'correctedMeal',
      'editedDrink',
      'editedVisit',
      'editedWeight',
      'loggedMeal',
    ]);
  });

  it('clears what devices and the system flagged', async () => {
    assert.deepEqual(
      (await listed(false)).filter((name) => name !== 'earlyVisit'),
      [
        'chipMeal',
        'disabled',
        'mealMoisture',
        'online',
        'unknownMeal',
        'untouchedDrink',
      ],
    );
  });

  it('lists a row that stored the flag as the integer 0 as unreviewed', async () => {
    assert.ok((await listed(false)).includes('earlyVisit'));
  });
});
