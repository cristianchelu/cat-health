import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { DeviceRosterEntry, GetDeviceRosterResponseDTO } from 'shared';
import { closePets, suggestLinksByName } from '../petLinks';

const MITZI = 70001;
const PIXEL = 70002;

const roster = (entries: DeviceRosterEntry[]): GetDeviceRosterResponseDTO => ({
  link_scope: 'device',
  remote_pets: [
    { external_id: '1', name: 'Tigger', pet_id: MITZI },
    { external_id: '2', name: 'Pixel', pet_id: PIXEL },
  ],
  facets: [
    {
      descriptor: {
        facet: 'weight',
        match_tolerance: 0.1,
      },
      entries,
    },
  ],
});

const entry = (fields: Partial<DeviceRosterEntry>): DeviceRosterEntry => ({
  external_pet_id: '1',
  pet_id: MITZI,
  desired: 4300,
  observed: 4300,
  op: 'in_sync',
  ...fields,
});

const tigger = { external_id: '1', name: 'Tigger', pet_id: MITZI };

describe('closePets', () => {
  it('names the pets the device may mistake this one for', () => {
    const close = closePets(
      roster([entry({ close_to: [PIXEL] })]),
      tigger,
      MITZI,
    );

    assert.deepEqual(close, [PIXEL]);
  });

  it('names none for a link changed but not saved', () => {
    const close = closePets(
      roster([entry({ close_to: [PIXEL] })]),
      tigger,
      PIXEL,
    );

    assert.deepEqual(close, []);
  });
});

describe('suggestLinksByName', () => {
  const pets = [
    { id: MITZI, name: 'Mitzi' },
    { id: PIXEL, name: 'pixel ' },
  ];

  it("matches a device's pets to ours by name, ignoring case and spaces", () => {
    const suggested = suggestLinksByName(
      [
        { external_id: '1', name: 'Tigger', pet_id: null },
        { external_id: '2', name: 'Pixel', pet_id: null },
      ],
      pets,
    );

    assert.deepEqual(suggested, { '2': PIXEL });
  });

  it('suggests nothing once the device has a link', () => {
    const suggested = suggestLinksByName(
      [
        { external_id: '1', name: 'Mitzi', pet_id: PIXEL },
        { external_id: '2', name: 'Pixel', pet_id: null },
      ],
      pets,
    );

    assert.deepEqual(suggested, {});
  });

  it('offers each of our pets once', () => {
    const suggested = suggestLinksByName(
      [
        { external_id: '1', name: 'Pixel', pet_id: null },
        { external_id: '2', name: 'Pixel', pet_id: null },
      ],
      pets,
    );

    assert.deepEqual(suggested, { '1': PIXEL });
  });
});
