import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { DEVICE_SIGNAL_KEYS, type DeviceSignal } from 'shared';
import type { Device, ProviderDeps } from '../../../types.ts';
import { testAccountDeps } from '../../../../../../test/helpers/accountDeps.ts';
import {
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../../../../../../test/helpers/testDb.ts';
import { FeederController } from '../FeederController.ts';
import { LitterController } from '../LitterController.ts';

let deps: ProviderDeps;
let ctx: TestDbContext;

before(async () => {
  ctx = await createTestDb();
  deps = testAccountDeps(ctx);
});

after(async () => {
  await destroyTestDb(ctx);
});

/** A device row as the integration manager hands a controller one. */
function deviceRow(
  seed: Pick<Device, 'id' | 'name' | 'type' | 'config'>,
): Device {
  return {
    ...seed,
    provider_account_id: 1,
    external_id: String(seed.id),
    enabled: 1,
    last_seen: null,
    status: null,
    created_at: 0,
    updated_at: 0,
  };
}

function litterSignals(petInTime: number | null): DeviceSignal[] {
  const controller = new LitterController(
    deviceRow({
      id: 1,
      name: 'Litter',
      type: 'litterbox',
      config: { device_type: 't5' },
    }),
    deps,
  );
  controller.updateFromCloud({
    state: {
      petInTime,
      cameraStatus: 1,
      battery: 4,
      workState: null,
    },
  });
  return controller.getSignals();
}

function feederSignals(
  eating: number | null,
  feeding: number | null,
): DeviceSignal[] {
  const controller = new FeederController(
    deviceRow({
      id: 2,
      name: 'Feeder',
      type: 'feeder',
      config: { device_type: 'd4h' },
    }),
    deps,
  );
  controller.updateFromCloud({
    state: {
      eating,
      feeding,
      cameraStatus: 1,
      batteryPower: 4,
    },
  });
  return controller.getSignals();
}

const occupancyOf = (signals: DeviceSignal[]) =>
  signals.find((signal) => signal.key === DEVICE_SIGNAL_KEYS.OCCUPANCY);

const activityOf = (signals: DeviceSignal[]) =>
  signals.find((signal) => signal.key === DEVICE_SIGNAL_KEYS.FEEDER_ACTIVITY);

describe('PetKit device signals', () => {
  it('reports litter occupancy from petInTime', () => {
    const occupied = occupancyOf(litterSignals(1_718_870_399_000));
    assert.ok(occupied);
    assert.deepEqual(occupied.value, {
      kind: 'text',
      key: 'devices.signals.values.occupied',
    });

    const idle = occupancyOf(litterSignals(null));
    assert.ok(idle);
    assert.deepEqual(idle.value, {
      kind: 'text',
      key: 'devices.signals.values.idle',
    });
  });

  it('reports feeder activity from eating or feeding', () => {
    const eating = activityOf(feederSignals(1, null));
    assert.ok(eating);
    assert.deepEqual(eating.value, {
      kind: 'text',
      key: 'devices.signals.values.active',
    });

    const feeding = activityOf(feederSignals(null, 1));
    assert.ok(feeding);
    assert.deepEqual(feeding.value, {
      kind: 'text',
      key: 'devices.signals.values.active',
    });

    const idle = activityOf(feederSignals(null, null));
    assert.ok(idle);
    assert.deepEqual(idle.value, {
      kind: 'text',
      key: 'devices.signals.values.idle',
    });
  });
});
