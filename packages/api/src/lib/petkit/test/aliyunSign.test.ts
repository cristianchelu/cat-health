import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  buildPetkitSubscribeTopic,
  buildPetkitWillTopic,
  parseMqttHost,
  signAliyunMqttCredentials,
} from '../mqtt/aliyunSign.ts';

describe('aliyunSign', () => {
  it('signs Aliyun MQTT credentials for the TLS mode', () => {
    const credentials = signAliyunMqttCredentials({
      productKey: 'a1PetKitKey',
      deviceName: 'petkit-account-123',
      deviceSecret: 'super-secret-device-key',
    });

    assert.deepEqual(credentials, {
      clientId: 'petkit-account-123|securemode=2,signmethod=hmacsha256|',
      username: 'petkit-account-123&a1PetKitKey',
      password:
        '41619aa6f76b5e84f6e41541539a1e3d0894e61c4140b63874f0daaaf6d10a2d',
    });
  });

  it('reaches the broker on the TLS port unless the host names another', () => {
    assert.deepEqual(
      [
        parseMqttHost('broker.example.com'),
        parseMqttHost('tcp://broker.example.com:1883'),
        parseMqttHost('tls://broker.example.com'),
        parseMqttHost('mqtts://broker.example.com:9883'),
      ],
      [
        { host: 'broker.example.com', port: 8883 },
        { host: 'broker.example.com', port: 8883 },
        { host: 'broker.example.com', port: 8883 },
        { host: 'broker.example.com', port: 9883 },
      ],
    );
  });

  it('rejects empty or invalid mqtt hosts', () => {
    assert.throws(() => parseMqttHost(''), /Empty mqtt host/);
    assert.throws(() => parseMqttHost('   '), /Empty mqtt host/);
    assert.throws(() => parseMqttHost(':1883'), /Invalid mqtt host/);
  });

  it('builds PetKit subscribe and will topics', () => {
    const iot = { productKey: 'pk', deviceName: 'dn' };
    assert.equal(buildPetkitSubscribeTopic(iot), '/pk/dn/user/get');
    assert.equal(buildPetkitWillTopic(iot), '/pk/dn/user/update');
  });
});
