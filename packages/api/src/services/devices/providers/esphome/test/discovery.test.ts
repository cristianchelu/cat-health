import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { mapEspHomeServiceToDiscovery } from '../discovery.ts';

describe('mapEspHomeServiceToDiscovery', () => {
  it('marks recognised projects importable', () => {
    const row = mapEspHomeServiceToDiscovery({
      host: 'litterbox.local',
      name: 'Litter monitor',
      port: 6053,
      addresses: ['192.0.2.20'],
      txt: {
        project_name: 'cristianchelu.litterboxmonitor',
        version: '1',
        mac: '00:00:5e:00:53:20',
      },
    });
    assert.ok(row);
    assert.equal(row.type, 'litterbox');
    assert.equal(row.supported, true);
    assert.equal(row.modelName, 'Litterbox Monitor');
  });

  it('connects over IPv4 when the device also announces IPv6', () => {
    const row = mapEspHomeServiceToDiscovery({
      host: 'litterbox.local',
      name: 'Litter monitor',
      port: 6053,
      addresses: ['2001:db8::20', '192.0.2.20'],
      txt: {
        project_name: 'cristianchelu.litterboxmonitor',
        version: '1',
        mac: '00:00:5e:00:53:20',
      },
    });
    assert.equal(row?.config.host, '192.0.2.20');
  });

  it('lists unknown projects as unsupported', () => {
    const row = mapEspHomeServiceToDiscovery({
      host: 'mystery.local',
      name: 'Unknown ESP',
      port: 6053,
      addresses: ['192.0.2.30'],
      txt: {
        project_name: 'someone.random-device',
        version: '1',
        mac: '00:00:5e:00:53:30',
      },
    });
    assert.ok(row);
    assert.equal(row.type, undefined);
    assert.equal(row.supported, false);
    assert.equal(row.modelName, 'someone.random-device');
    assert.equal(row.config.projectName, 'someone.random-device');
  });
});
