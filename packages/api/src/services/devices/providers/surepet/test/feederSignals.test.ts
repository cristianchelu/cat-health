import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import {
  DEVICE_SIGNAL_KEYS,
  ProductId,
  SurePetBowlType,
  SurePetFoodType,
  type DeviceSignal,
} from 'shared';

import { FeederController } from '../FeederController.ts';
import type { SurePetCloudDevice } from '../types.ts';
import type { Device } from '../../../../../database/types/DeviceTable.ts';
import type { AccountDeps } from '../../../types.ts';
import {
  insertDevice,
  insertProviderAccount,
} from '../../../../../../test/helpers/fixtures.ts';
import { surePetAccountDeps } from '../../../../../../test/helpers/surePetCloud.ts';
import {
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../../../../../../test/helpers/testDb.ts';

/** A `GET /api/device/{id}` body for a feeder with these bowls, as the cloud sends it. */
function feederPayload(
  bowlType: number,
  bowls: Array<{ target: number; weight: number }>,
): SurePetCloudDevice {
  return {
    id: 50002,
    product_id: ProductId.FEEDER_CONNECT,
    status: {
      online: true,
      bowl_status: bowls.map((bowl, position) => ({
        position,
        current_weight: bowl.weight,
      })),
    },
    control: {
      bowls: {
        type: bowlType,
        settings: bowls.map((bowl) => ({
          food_type: SurePetFoodType.WET,
          target: bowl.target,
        })),
      },
    },
  };
}

const fillOf = (signals: DeviceSignal[]) =>
  signals.find((signal) => signal.key === DEVICE_SIGNAL_KEYS.FEEDER_FILL);

describe('SurePet feeder signals', () => {
  let ctx: TestDbContext;
  let device: Device;
  let deps: AccountDeps;

  before(async () => {
    ctx = await createTestDb();
    const account = await insertProviderAccount(ctx.db, {
      provider: 'surepet',
    });
    device = await insertDevice(ctx.db, {
      provider_account_id: account.id,
      type: 'feeder',
      external_id: '50002',
      config: { product_id: ProductId.FEEDER_CONNECT, household_id: 1 },
    });
    deps = surePetAccountDeps(ctx);
  });

  after(async () => {
    await destroyTestDb(ctx);
  });

  const signalsAfter = (payload: SurePetCloudDevice) => {
    const controller = new FeederController(device, deps);
    controller.updateFromCloudPayload(payload);
    return controller.getSignals();
  };

  it('reads an overfilled bowl as full rather than over 100%', () => {
    const fill = fillOf(
      signalsAfter(
        feederPayload(SurePetBowlType.LARGE, [{ target: 30, weight: 50 }]),
      ),
    );

    assert.ok(fill);
    assert.deepEqual(fill.value, { kind: 'percent', value: 100 });
    assert.deepEqual(fill.severity, { kind: 'percent', value: 100 });
  });

  it('does not report a negative reading as an empty bowl', () => {
    const fill = fillOf(
      signalsAfter(
        feederPayload(SurePetBowlType.LARGE, [{ target: 30, weight: -24 }]),
      ),
    );

    assert.ok(fill);
    assert.deepEqual(fill.value, { kind: 'none' });
    assert.equal(fill.severity, undefined);
  });

  it('scores a dual bowl on its emptier half', () => {
    const fill = fillOf(
      signalsAfter(
        feederPayload(SurePetBowlType.TWO_SMALL, [
          { target: 40, weight: 2 },
          { target: 40, weight: 35.2 },
        ]),
      ),
    );

    assert.ok(fill);
    assert.equal(fill.display.kind, 'split');
    assert.deepEqual(fill.severity, { kind: 'percent', value: 5 });
  });

  it('ignores an unusable half when scoring a dual bowl', () => {
    const fill = fillOf(
      signalsAfter(
        feederPayload(SurePetBowlType.TWO_SMALL, [
          { target: 40, weight: -4.8 },
          { target: 40, weight: 32 },
        ]),
      ),
    );

    assert.ok(fill);
    assert.deepEqual(fill.severity, { kind: 'percent', value: 80 });
  });
});
