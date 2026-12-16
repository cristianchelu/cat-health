import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { PetKitCloudDevice } from '../../../../../lib/petkit/types/device.ts';
import {
  mapPetKitCloudDeviceToDiscovery,
  resolvePetKitModelName,
} from '../discovery.ts';
import { PetKitProvider } from '../PetKitProvider.ts';

function cloudDevice(
  overrides: Partial<PetKitCloudDevice> & Pick<PetKitCloudDevice, 'deviceId'>,
): PetKitCloudDevice {
  return {
    createdAt: overrides.createdAt ?? 0,
    deviceName: overrides.deviceName ?? 'Device',
    deviceType: overrides.deviceType ?? 't5',
    groupId: overrides.groupId ?? 1,
    type: overrides.type ?? 7,
    typeCode: overrides.typeCode ?? 0,
    uniqueId: overrides.uniqueId ?? String(overrides.deviceId),
    ...overrides,
  };
}

describe('mapPetKitCloudDeviceToDiscovery', () => {
  it('marks camera litter and feeder models importable', () => {
    const litter = mapPetKitCloudDeviceToDiscovery(
      cloudDevice({ deviceId: 1, deviceType: 't5', deviceName: 'Litter T5' }),
    );
    assert.equal(litter.type, 'litterbox');
    assert.equal(litter.supported, true);

    const feeder = mapPetKitCloudDeviceToDiscovery(
      cloudDevice({ deviceId: 2, deviceType: 'd4h', deviceName: 'Feeder D4H' }),
    );
    assert.equal(feeder.type, 'feeder');
    assert.equal(feeder.supported, true);
  });

  it('lists fountain models as water_fountain but unsupported', () => {
    const fountain = mapPetKitCloudDeviceToDiscovery(
      cloudDevice({
        deviceId: 3,
        deviceType: 'w5',
        deviceName: 'Eversweet 3 Pro',
      }),
    );
    assert.equal(fountain.type, 'water_fountain');
    assert.equal(fountain.supported, false);
  });

  it('lists unrecognised SKUs with supported false and no type', () => {
    const unknown = mapPetKitCloudDeviceToDiscovery(
      cloudDevice({
        deviceId: 4,
        deviceType: 'x9',
        deviceName: 'Mystery box',
      }),
    );
    assert.equal(unknown.type, undefined);
    assert.equal(unknown.supported, false);
    assert.equal(unknown.config.device_type, 'x9');
  });

  it('lists non-camera litter as unsupported litterbox', () => {
    const t3 = mapPetKitCloudDeviceToDiscovery(
      cloudDevice({ deviceId: 5, deviceType: 't3', deviceName: 'Litter T3' }),
    );
    assert.equal(t3.type, 'litterbox');
    assert.equal(t3.supported, false);
  });

  it('resolves marketing names from the PetKit device catalog', () => {
    const device = cloudDevice({
      deviceId: 3,
      deviceType: 'w5',
      type: 12,
      typeCode: 0,
    });
    const modelName = resolvePetKitModelName(device, [
      {
        deviceTypeId: 12,
        typeId: 0,
        category: 'fountain',
        labelName: 'eversweet 3 pro uvc',
        labelUrl: '',
        seqId: 0,
        typeCode: 0,
      },
    ]);
    assert.equal(modelName, 'Eversweet 3 Pro Uvc');

    const row = mapPetKitCloudDeviceToDiscovery(device, [
      {
        deviceTypeId: 12,
        typeId: 0,
        category: 'fountain',
        labelName: 'Eversweet 3 Pro UVC',
        labelUrl: '',
        seqId: 0,
        typeCode: 0,
      },
    ]);
    assert.equal(row.modelName, 'Eversweet 3 Pro UVC');
  });

  const CATALOG = [
    {
      deviceTypeId: 12,
      typeId: 0,
      category: 'fountain',
      labelName: 'Eversweet 3 Pro UVC',
      labelUrl: '',
      seqId: 0,
      typeCode: 0,
    },
  ];

  it('keeps the catalog model, so the device reports it once registered', () => {
    const row = mapPetKitCloudDeviceToDiscovery(
      cloudDevice({ deviceId: 3, deviceType: 'w5', type: 12, typeCode: 0 }),
      CATALOG,
    );

    assert.equal(
      new PetKitProvider().deviceModel({ config: row.config }),
      'Eversweet 3 Pro UVC',
    );
  });

  it('names an unnamed device after its model', () => {
    const row = mapPetKitCloudDeviceToDiscovery(
      cloudDevice({
        deviceId: 3,
        deviceType: 'w5',
        deviceName: '',
        type: 12,
        typeCode: 0,
      }),
      CATALOG,
    );

    assert.equal(row.name, 'Eversweet 3 Pro UVC');
  });
});
