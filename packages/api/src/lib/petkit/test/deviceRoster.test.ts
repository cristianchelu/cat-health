import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  mergePetKitDeviceLists,
  normalizeDevice,
  readDeviceRoster,
} from '../types/device.ts';

describe('readDeviceRoster', () => {
  it('parses flat v2 roster rows', () => {
    const devices = readDeviceRoster(
      {
        devices: [
          {
            type: 'w5',
            id: 100008812,
            name: 'Eversweet 3 Pro',
            createdAt: 1700000000,
            deviceTypeId: 12,
            typeCode: 0,
            deviceTypeAndId: 'w5-100008812',
          },
        ],
      },
      'roster',
      1001,
    );

    assert.equal(devices.length, 1);
    assert.equal(devices[0]?.deviceId, 100008812);
    assert.equal(devices[0]?.deviceType, 'w5');
    assert.equal(devices[0]?.deviceName, 'eversweet 3 pro');
    assert.equal(devices[0]?.groupId, 1001);
  });

  it('parses nested legacy roster rows', () => {
    const devices = readDeviceRoster(
      {
        devices: [
          {
            type: 'W5',
            data: {
              id: 100008812,
              name: 'Fountain',
              createdAt: 1700000000,
            },
          },
        ],
      },
      'roster',
      1001,
    );

    assert.equal(devices.length, 1);
    assert.equal(devices[0]?.deviceType, 'w5');
    assert.equal(devices[0]?.deviceName, 'fountain');
  });
});

describe('mergePetKitDeviceLists', () => {
  it('keeps family-list rows and appends roster-only devices', () => {
    const family = [
      normalizeDevice({
        createdAt: 0,
        deviceId: 501,
        deviceName: 'litter t5',
        deviceType: 't5',
        groupId: 1001,
        type: 7,
        typeCode: 0,
        uniqueId: 't5-501',
      }),
    ];
    const roster = [
      normalizeDevice({
        createdAt: 0,
        deviceId: 502,
        deviceName: 'eversweet',
        deviceType: 'w5',
        groupId: 1001,
        type: 12,
        typeCode: 0,
        uniqueId: 'w5-502',
      }),
    ];

    const merged = mergePetKitDeviceLists(family, roster);
    assert.deepEqual(
      merged.map((device) => device.deviceId),
      [501, 502],
    );
  });

  it('does not duplicate devices already on the family list', () => {
    const family = [
      normalizeDevice({
        createdAt: 0,
        deviceId: 501,
        deviceName: 'litter t5',
        deviceType: 't5',
        groupId: 1001,
        type: 7,
        typeCode: 0,
        uniqueId: 't5-501',
      }),
    ];
    const roster = [
      normalizeDevice({
        createdAt: 0,
        deviceId: 501,
        deviceName: 'duplicate',
        deviceType: 't5',
        groupId: 1001,
        type: 7,
        typeCode: 0,
        uniqueId: 't5-501',
      }),
    ];

    const merged = mergePetKitDeviceLists(family, roster);
    assert.equal(merged.length, 1);
    assert.equal(merged[0]?.deviceName, 'litter t5');
  });
});
