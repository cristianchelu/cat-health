import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';

import { PETKIT_BASE_URLS } from '../const/endpoints.ts';
import { readRegionServers } from '../types/region.ts';
import { groupRegionServers } from '../utils/regionServers.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
const regionServersFixture = readRegionServers(
  JSON.parse(
    readFileSync(join(__dirname, 'fixtures/region-servers.json'), 'utf8'),
  ),
  'region servers',
  () => assert.fail('every region should pass its check'),
);

describe('groupRegionServers', () => {
  it('groups countries by gateway', () => {
    const groups = groupRegionServers(regionServersFixture);
    const eu = groups.find(
      (group) => group.gateway === 'https://api.eu-pet.com/latest/',
    );

    assert.ok(eu);
    assert.deepEqual(eu.countries, ['DE', 'FR']);
    assert.equal(eu.representativeCountry, 'DE');
    assert.equal(eu.label, 'Europe');
  });

  it('appends China when missing from the payload', () => {
    const groups = groupRegionServers(regionServersFixture);
    const china = groups.find(
      (group) => group.gateway === PETKIT_BASE_URLS.china,
    );

    assert.ok(china);
    assert.deepEqual(china.countries, ['CN']);
    assert.equal(china.representativeCountry, 'CN');
    assert.equal(china.label, 'China');
  });

  it('sorts groups by label', () => {
    const groups = groupRegionServers(regionServersFixture);
    const labels = groups.map((group) => group.label);
    assert.deepEqual(
      labels,
      [...labels].sort((a, b) => a.localeCompare(b)),
    );
  });

  it('returns only China for an empty payload', () => {
    const groups = groupRegionServers([]);
    assert.equal(groups.length, 1);
    assert.equal(groups[0]?.gateway, PETKIT_BASE_URLS.china);
  });
});
