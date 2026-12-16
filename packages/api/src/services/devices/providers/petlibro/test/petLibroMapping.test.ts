import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { discoverPetLibroDevices, remotePetsFromCloud } from '../discovery.ts';
import { PetLibroProvider } from '../PetLibroProvider.ts';
import {
  dispensesFromRecords,
  dispenseEvent,
  gramsPerPortion,
} from '../workRecords.ts';
import {
  DEVICE_LIST,
  FEEDER_SN,
  FOUNTAIN_SN,
  PET_LIST,
} from './petLibroFixtures.ts';

describe('PetLibro discovery', () => {
  const discovered = discoverPetLibroDevices(DEVICE_LIST);

  it('offers feeders and fountains under our device types, keyed by serial', () => {
    assert.deepEqual(
      discovered.map((d) => [d.externalId, d.type]),
      [
        [FEEDER_SN, 'feeder'],
        [FOUNTAIN_SN, 'water_fountain'],
      ],
    );
  });

  it('names an unnamed device after its product and serial', () => {
    assert.equal(
      discovered[1].name,
      `Dockstream Smart RFID Fountain (${FOUNTAIN_SN})`,
    );
  });

  it('keeps the product in the device config', () => {
    assert.deepEqual(discovered[0].config, {
      product_name: 'Granary Smart Feeder',
      product_identifier: 'PLAF103',
    });
  });

  it('lists remote pets with their tag when they have one', () => {
    assert.deepEqual(remotePetsFromCloud(PET_LIST), [
      { external_id: '101', name: 'Jazz', metadata: { rfid: 'A1B2C3' } },
      { external_id: '102', name: 'Luna' },
    ]);
  });
});

describe('PetLibro work records', () => {
  const release = (
    id: string,
    recordTime: number,
    actualGrainNum: number,
    eventType?: string,
  ) => ({
    id,
    type: 'GRAIN_OUTPUT_SUCCESS',
    recordTime,
    actualGrainNum,
    ...(eventType ? { eventType } : {}),
  });

  it('keeps completed releases only, oldest first and one per record', () => {
    const dispenses = dispensesFromRecords([
      release('r3', 3_000, 2),
      release('r1', 1_000, 1),
      release('r3', 3_000, 2),
      release('r4', 4_000, 0),
      {
        id: 'r5',
        type: 'SOMETHING_ELSE',
        recordTime: 5_000,
        actualGrainNum: 3,
      },
    ]);

    assert.deepEqual(
      dispenses.map((dispense) => dispense.id),
      ['r1', 'r3'],
    );
  });

  it('keeps two releases filed at the same time', () => {
    const dispenses = dispensesFromRecords([
      release('r1', 1_000, 1),
      release('r2', 1_000, 1),
    ]);

    assert.equal(dispenses.length, 2);
  });

  it('credits a release the meal plan triggered to the device', () => {
    const [dispense] = dispensesFromRecords([
      release('r1', 1_000, 1, 'FEEDING_PLAN_SUCCESS'),
    ]);

    assert.equal(
      dispenseEvent(dispense, gramsPerPortion(undefined), undefined).caused_by,
      'device',
    );
  });

  it('leaves a release with no stated trigger unknown', () => {
    const [dispense] = dispensesFromRecords([release('r1', 1_000, 1)]);

    assert.equal(
      dispenseEvent(dispense, gramsPerPortion(undefined), undefined).caused_by,
      'unknown',
    );
  });

  it('serves the weighed grams per portion', () => {
    const [dispense] = dispensesFromRecords([release('r1', 1_000, 3)]);
    const weighed = gramsPerPortion({
      product_name: 'x',
      grams_per_portion: 7.5,
    });

    assert.equal(dispenseEvent(dispense, weighed, undefined).data.amount, 22.5);
  });

  it('serves the app nominal portion without a weighing, and says it is an estimate', () => {
    const [dispense] = dispensesFromRecords([release('r1', 1_000, 3)]);
    const event = dispenseEvent(
      dispense,
      gramsPerPortion(undefined),
      undefined,
    );

    assert.deepEqual(
      [event.data.amount, event.provider_data],
      [
        30,
        {
          provider: 'petlibro',
          portions: 3,
          grams_per_portion_source: 'nominal',
        },
      ],
    );
  });
});

describe('PetLibro account config edits', () => {
  const provider = new PetLibroProvider();
  const before = { email: 'a@example.com', password: 'one', region: 'US' };
  const runtime = { token: 'tok', sync: { work_records: { [FEEDER_SN]: 1 } } };

  it('drops only the token when the password changes', () => {
    assert.deepEqual(
      provider.reconcileRuntimeState({
        previousConfig: before,
        nextConfig: { ...before, password: 'two' },
        runtimeState: runtime,
      }),
      { sync: runtime.sync },
    );
  });

  it('drops token and cursors for another account', () => {
    assert.deepEqual(
      provider.reconcileRuntimeState({
        previousConfig: before,
        nextConfig: { ...before, email: 'b@example.com' },
        runtimeState: runtime,
      }),
      {},
    );
  });

  it('refuses another account while devices are registered', () => {
    assert.match(
      provider.validateAccountConfigChange({
        previousConfig: before,
        nextConfig: { ...before, email: 'b@example.com' },
        registeredDeviceCount: 1,
      }) ?? '',
      /Remove the devices first/,
    );
  });
});
