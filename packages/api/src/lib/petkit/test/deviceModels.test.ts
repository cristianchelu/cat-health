import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  buildDeviceDetailRequest,
  buildFeederRecordsRequest,
  buildLitterRecordsRequest,
  buildPetOutGraphRequest,
} from '../devices/apiRoutes.ts';
import type { PetKitCloudDevice } from '../types/device.ts';

const feederDevice: PetKitCloudDevice = {
  createdAt: 1700000000,
  deviceId: 900009999,
  deviceName: 'yumshare',
  deviceType: 'd4h',
  groupId: 1,
  type: 8,
  typeCode: 0,
  uniqueId: 'd4h-900009999',
};

const litterDevice: PetKitCloudDevice = {
  createdAt: 1700000000,
  deviceId: 501,
  deviceName: 'litter t5',
  deviceType: 't5',
  groupId: 1,
  type: 7,
  typeCode: 0,
  uniqueId: 't5-501',
};

describe('device api routes', () => {
  it('builds device detail requests', () => {
    assert.deepEqual(buildDeviceDetailRequest(feederDevice), {
      method: 'POST',
      path: 'd4h/device_detail',
      params: { id: 900009999 },
    });
  });

  it('builds camera feeder record requests', () => {
    assert.deepEqual(buildFeederRecordsRequest(feederDevice, '20260720'), {
      method: 'POST',
      path: 'd4h/getDeviceRecord',
      params: {
        days: '20260720',
        deviceId: 900009999,
      },
    });
  });

  it('builds camera litter record requests', () => {
    const request = buildLitterRecordsRequest(litterDevice);
    assert.equal(request.method, 'POST');
    assert.equal(request.path, 't5/getDeviceRecordRelease');
    assert.equal(request.params?.deviceId, 501);
    assert.equal(request.params?.type, 0);
    assert.equal(typeof request.params?.timestamp, 'number');
  });

  it('builds pet out graph requests for camera litter', () => {
    const request = buildPetOutGraphRequest(litterDevice);
    assert.equal(request.path, 't5/getPetOutGraph');
    assert.equal(request.params?.deviceId, 501);
  });
});
