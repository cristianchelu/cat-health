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

const flagOf = (signals: DeviceSignal[], key: string) =>
  signals.find((signal) => signal.key === key)?.value;

const ON = { kind: 'flag', on: true };
const OFF = { kind: 'flag', on: false };

describe('PetKit device signals', () => {
  it('says a pet is in the litter box while it has a time it went in', () => {
    assert.deepEqual(
      flagOf(litterSignals(1_718_870_399_000), DEVICE_SIGNAL_KEYS.PET_PRESENT),
      ON,
    );
  });

  it('says no pet is in the litter box without one', () => {
    assert.deepEqual(
      flagOf(litterSignals(null), DEVICE_SIGNAL_KEYS.PET_PRESENT),
      OFF,
    );
  });

  it('says a pet is at the feeder while it eats', () => {
    assert.deepEqual(
      flagOf(feederSignals(1, null), DEVICE_SIGNAL_KEYS.PET_PRESENT),
      ON,
    );
  });

  it('tells the feeder dispensing apart from a pet eating', () => {
    const signals = feederSignals(null, 1);
    assert.deepEqual(
      [
        flagOf(signals, DEVICE_SIGNAL_KEYS.PET_PRESENT),
        flagOf(signals, DEVICE_SIGNAL_KEYS.DISPENSING),
      ],
      [OFF, ON],
    );
  });
});
