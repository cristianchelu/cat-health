import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { ProductId } from 'shared';

import { mapSurePetCloudDeviceToDiscovery } from '../discovery.ts';
import type { SurePetCloudDevice } from '../types.ts';

function cloudDevice(
  overrides: Partial<SurePetCloudDevice> & Pick<SurePetCloudDevice, 'id'>,
): SurePetCloudDevice {
  return {
    product_id: overrides.product_id ?? ProductId.FEEDER_CONNECT,
    ...overrides,
  };
}

describe('mapSurePetCloudDeviceToDiscovery', () => {
  it('marks Feeder Connect importable', () => {
    const row = mapSurePetCloudDeviceToDiscovery(
      cloudDevice({
        id: 10,
        name: 'Kitchen feeder',
        product_id: ProductId.FEEDER_CONNECT,
        serial_number: 'SN-1',
      }),
      42,
    );
    assert.equal(row.type, 'feeder');
    assert.equal(row.supported, true);
    assert.equal(row.modelName, 'Microchip Pet Feeder Connect');
    assert.equal(row.config.household_id, 42);
  });

  it('lists a flap without a catalog type as unsupported', () => {
    const flap = mapSurePetCloudDeviceToDiscovery(
      cloudDevice({
        id: 11,
        name: 'Back door flap',
        product_id: ProductId.PET_DOOR,
      }),
      42,
    );
    assert.equal(flap.type, undefined);
    assert.equal(flap.supported, false);
    assert.equal(flap.config.product_id, ProductId.PET_DOOR);
  });

  it('lists Poseidon as water_fountain but unsupported', () => {
    const fountain = mapSurePetCloudDeviceToDiscovery(
      cloudDevice({
        id: 12,
        name: 'Poseidon',
        product_id: ProductId.POSEIDON_CONNECT,
      }),
      42,
    );
    assert.equal(fountain.type, 'water_fountain');
    assert.equal(fountain.supported, false);
    assert.equal(fountain.modelName, 'Felaqua Connect');
  });
});
