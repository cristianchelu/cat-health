import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import type { FastifyInstance } from 'fastify';
import type { GetDeviceRosterResponseDTO } from 'shared';

import { composeControlSurface } from '../../src/services/devices/control/composeControlSurface.ts';
import { DeviceControl } from '../../src/services/devices/control/DeviceControl.ts';
import type {
  ControlSurface,
  RosterView,
} from '../../src/services/devices/control/types.ts';
import { RosterReconciler } from '../../src/services/roster/RosterReconciler.ts';
import {
  createStubAccountManager,
  createStubDeviceController,
} from '../helpers/accountManagerDoubles.ts';
import {
  insertDevice,
  insertPet,
  insertPetPresenceEvent,
  insertProviderAccount,
  insertWeightMeasurementEvent,
} from '../helpers/fixtures.ts';
import { createTestIntegrationManager } from '../helpers/integrationManager.ts';
import {
  createTestApp,
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../helpers/testDb.ts';

interface BoxState {
  slots: Map<string, number | null>;
  writes: number;
  silent: boolean;
}

const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000);

/**
 * A litterbox with three cats whose channel writes straight into its
 * state, as a device that stores what it is sent would. `silent` is one that does
 * not answer.
 */
function rosterSurface(state: BoxState): ControlSurface {
  return composeControlSurface<() => void, BoxState>({
    state: () => state,
    roster: {
      read: async (): Promise<RosterView | null> => {
        if (state.silent) return null;
        return {
          remotePets: [
            { id: '1', name: 'Tigger' },
            { id: '2', name: 'Pixel' },
            { id: '3', name: 'Shadow' },
          ],
          facets: {
            weight: {
              descriptor: { facet: 'weight', match_tolerance: 0.1 },
              observed: new Map(state.slots),
            },
          },
        };
      },
      encode: ({ externalPetId, value }) => [
        () => {
          state.slots.set(externalPetId, value);
          state.writes += 1;
        },
      ],
    },
    channel: {
      submit: async (write) => {
        write();
        return { status: 'applied' };
      },
    },
  });
}

describe('device roster routes', () => {
  let ctx: TestDbContext;
  let app: FastifyInstance;
  let reconciler: RosterReconciler;
  let accountId: number;
  let mitzi: number;
  let pixel: number;
  let shadow: number;
  const surfaces = new Map<number, ControlSurface>();

  async function addBox(
    slots: Record<string, number | null>,
  ): Promise<{ id: number; state: BoxState }> {
    const device = await insertDevice(ctx.db, {
      provider_account_id: accountId,
      external_id: `box-${surfaces.size}`,
      name: 'Litterbox',
      type: 'litterbox',
    });
    const state: BoxState = {
      slots: new Map(Object.entries(slots)),
      writes: 0,
      silent: false,
    };
    surfaces.set(device.id, rosterSurface(state));
    return { id: device.id, state };
  }

  const link = (deviceId: number, links: Record<string, number>) =>
    app.inject({
      method: 'PUT',
      url: `/api/devices/${deviceId}/pet-links`,
      payload: Object.entries(links).map(([external_pet_id, pet_id]) => ({
        external_pet_id,
        pet_id,
      })),
    });

  const roster = async (deviceId: number) => {
    const res = await app.inject({
      method: 'GET',
      url: `/api/devices/${deviceId}/roster`,
    });
    assert.equal(res.statusCode, 200);
    return res.json<GetDeviceRosterResponseDTO>();
  };

  const reconcile = async (deviceId: number) => {
    const result = await reconciler.reconcile(deviceId);
    assert.ok(result.ok);
    return result.value.writes.map(({ command, settlement }) => [
      command.externalPetId,
      command.value,
      settlement.status,
    ]);
  };

  const ops = (body: GetDeviceRosterResponseDTO) =>
    body.facets[0]?.entries.map((entry) => [
      entry.external_pet_id,
      entry.op,
      entry.desired,
    ]);

  before(async () => {
    ctx = await createTestDb();
    const account = await insertProviderAccount(ctx.db, { name: 'Boxes' });
    accountId = account.id;

    mitzi = (await insertPet(ctx.db, { name: 'Mitzi' })).id;
    pixel = (await insertPet(ctx.db, { name: 'Pixel' })).id;
    shadow = (await insertPet(ctx.db, { name: 'Shadow' })).id;
    await insertWeightMeasurementEvent(ctx.db, {
      pet_id: mitzi,
      weight: 4300,
      timestamp: hoursAgo(5),
    });
    await insertWeightMeasurementEvent(ctx.db, {
      pet_id: pixel,
      weight: 5600,
      timestamp: hoursAgo(5),
    });
    await insertWeightMeasurementEvent(ctx.db, {
      pet_id: shadow,
      weight: 3800,
      timestamp: hoursAgo(5),
    });
    await insertPetPresenceEvent(ctx.db, {
      pet_id: shadow,
      state: 'away',
      previous_state: 'home',
      timestamp: hoursAgo(1),
    });

    const integrationManager = createTestIntegrationManager(ctx.db, {
      accountManagers: new Map([
        [
          account.id,
          createStubAccountManager({
            accountId: account.id,
            instantiateDeviceController: (row) =>
              createStubDeviceController(row, {
                controls: () => surfaces.get(row.id),
              }),
          }),
        ],
      ]),
    });
    const deviceControl = new DeviceControl({ context: integrationManager });
    reconciler = new RosterReconciler({
      db: ctx.db,
      control: deviceControl,
      context: integrationManager,
    });
    app = await createTestApp(ctx, {
      integrationManager,
      deviceControl,
      rosterReconciler: reconciler,
    });
  });

  after(async () => {
    await app.close();
    await destroyTestDb(ctx);
  });

  it('lists the device’s remote pets with the pets linked to them', async () => {
    const box = await addBox({ '1': null, '2': null, '3': null });
    const res = await link(box.id, { '2': mitzi });
    assert.equal(res.statusCode, 200);

    const body = await roster(box.id);

    assert.equal(body.link_scope, 'device');
    assert.deepEqual(body.remote_pets, [
      { external_id: '1', name: 'Tigger', pet_id: null },
      { external_id: '2', name: 'Pixel', pet_id: mitzi },
      { external_id: '3', name: 'Shadow', pet_id: null },
    ]);
  });

  it('writes nothing to the device by saving its links', async () => {
    const box = await addBox({ '1': 3900 });

    await link(box.id, { '1': mitzi });

    assert.equal(box.state.writes, 0);
  });

  it('plans to set a drifted weight, leave a matching one and clear a pet that is away', async () => {
    const box = await addBox({ '1': 3900, '2': 5605, '3': 3800 });
    await link(box.id, { '1': mitzi, '2': pixel, '3': shadow });

    assert.deepEqual(ops(await roster(box.id)), [
      ['1', 'set', 4300],
      ['2', 'in_sync', 5600],
      ['3', 'clear', null],
    ]);
    assert.equal(box.state.writes, 0);
  });

  it('writes the record’s weights into the device and leaves it in step', async () => {
    const box = await addBox({ '1': 3900, '2': 5605, '3': 3800 });
    await link(box.id, { '1': mitzi, '2': pixel, '3': shadow });

    const outcome = await reconcile(box.id);

    assert.deepEqual(outcome, [
      ['1', 4300, 'applied'],
      ['3', null, 'applied'],
    ]);
    assert.deepEqual(Object.fromEntries(box.state.slots), {
      '1': 4300,
      '2': 5605,
      '3': null,
    });
    assert.deepEqual(ops(await roster(box.id)), [
      ['1', 'in_sync', 4300],
      ['2', 'in_sync', 5600],
      ['3', 'in_sync', null],
    ]);
  });

  it('says so when the device does not answer what it holds', async () => {
    const box = await addBox({ '1': 3900 });
    box.state.silent = true;

    const res = await app.inject({
      method: 'GET',
      url: `/api/devices/${box.id}/roster`,
    });

    assert.equal(res.statusCode, 503);
    assert.match(res.json<{ message: string }>().message, /did not answer/);
  });

  it('gives the device the last real weight once a false reading is deleted', async () => {
    const box = await addBox({ '1': 4300 });
    await link(box.id, { '1': mitzi });
    const falseReading = await insertWeightMeasurementEvent(ctx.db, {
      pet_id: mitzi,
      weight: 3700,
      timestamp: hoursAgo(2),
    });
    await reconcile(box.id);
    assert.equal(box.state.slots.get('1'), 3700);

    const del = await app.inject({
      method: 'DELETE',
      url: `/api/events/${falseReading.id}`,
    });
    assert.equal(del.statusCode, 200);
    await reconcile(box.id);

    assert.equal(box.state.slots.get('1'), 4300);
  });

  it('refuses a pet linked to two remote pets', async () => {
    const box = await addBox({ '1': null, '2': null });

    const res = await link(box.id, { '1': mitzi, '2': mitzi });

    assert.equal(res.statusCode, 400);
  });

  it('refuses device links for a provider that keeps links on the account', async () => {
    const account = await insertProviderAccount(ctx.db, {
      provider: 'petkit',
      name: 'Cloud',
    });
    const device = await insertDevice(ctx.db, {
      provider_account_id: account.id,
      external_id: 'cloud-box',
      name: 'Cloud box',
      type: 'litterbox',
    });

    const res = await link(device.id, { '1': mitzi });

    assert.equal(res.statusCode, 409);
  });
});
