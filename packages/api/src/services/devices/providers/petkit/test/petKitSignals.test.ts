import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { DEVICE_SIGNAL_KEYS, type DeviceSignal } from 'shared';
import type { Device, ProviderDeps } from '../../../types.ts';
import { testAccountDeps } from '../../../../../../test/helpers/accountDeps.ts';
import {
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../../../../../../test/helpers/testDb.ts';
import type { FeederState } from '../../../../../lib/petkit/types/feeder.ts';
import type { LitterState } from '../../../../../lib/petkit/types/litter.ts';
import { FeederController } from '../FeederController.ts';
import { LitterController } from '../LitterController.ts';

let deps: ProviderDeps;
let ctx: TestDbContext;

before(async () => {
  ctx = await createTestDb();
  deps = testAccountDeps(ctx);
});

after(async () => {
  await destroyTestDb(ctx);
});

/** A device row as the integration manager hands a controller one. */
function deviceRow(
  seed: Pick<Device, 'id' | 'name' | 'type' | 'config'>,
): Device {
  return {
    ...seed,
    provider_account_id: 1,
    external_id: String(seed.id),
    enabled: 1,
    last_seen: null,
    status: null,
    created_at: 0,
    updated_at: 0,
  };
}

const NO_FEEDER_READINGS: FeederState = {
  eating: null,
  feeding: null,
  cameraStatus: null,
  pim: 1,
  batteryPower: null,
  food: null,
  food1: null,
  food2: null,
  desiccantLeftDays: null,
  errorCode: null,
  wifiRssi: null,
};

const NO_LITTER_READINGS: LitterState = {
  petInTime: null,
  cameraStatus: null,
  battery: null,
  workState: null,
  pim: 1,
  sandLack: null,
  boxFull: null,
  boxState: null,
  deodorantLeftDays: null,
  purificationLeftDays: null,
  errorCode: null,
  wifiRssi: null,
};

function litterBox(deviceType: 't5' | 't6', state: Partial<LitterState>) {
  const controller = new LitterController(
    deviceRow({
      id: 1,
      name: 'Litter',
      type: 'litterbox',
      config: { device_type: deviceType },
    }),
    deps,
  );
  controller.updateFromCloud({ state: { ...NO_LITTER_READINGS, ...state } });
  return controller;
}

function feeder(deviceType: 'd4h' | 'd4sh', state: Partial<FeederState>) {
  const controller = new FeederController(
    deviceRow({
      id: 2,
      name: 'Feeder',
      type: 'feeder',
      config: { device_type: deviceType },
    }),
    deps,
  );
  controller.updateFromCloud({ state: { ...NO_FEEDER_READINGS, ...state } });
  return controller;
}

function litterSignals(petInTime: number | null): DeviceSignal[] {
  return litterBox('t5', { petInTime }).getSignals();
}

function feederSignals(
  eating: number | null,
  feeding: number | null,
): DeviceSignal[] {
  return feeder('d4h', { eating, feeding }).getSignals();
}

const signalOf = (signals: DeviceSignal[], key: string) =>
  signals.find((signal) => signal.key === key);

const flagOf = (signals: DeviceSignal[], key: string) =>
  signalOf(signals, key)?.value;

/** The word a signal reads as, or the words of a split signal's cells. */
const wordsOf = (signal: DeviceSignal | undefined) => {
  if (signal?.display.kind === 'split') {
    return signal.display.cells.map((cell) =>
      cell.value.kind === 'text' ? cell.value.key : null,
    );
  }
  return signal?.value.kind === 'text' ? signal.value.key : signal?.value;
};

const feederSensor = (
  deviceType: 'd4h' | 'd4sh',
  state: Partial<FeederState>,
  key: string,
) => signalOf(feeder(deviceType, state).getSignals(), key);

const litterSensor = (
  deviceType: 't5' | 't6',
  state: Partial<LitterState>,
  key: string,
) => signalOf(litterBox(deviceType, state).getSignals(), key);

const ON = { kind: 'flag', on: true };
const OFF = { kind: 'flag', on: false };

describe('PetKit device signals', () => {
  it('says a pet is in the litter box while it has a time it went in', () => {
    assert.deepEqual(
      flagOf(litterSignals(1_718_870_399_000), DEVICE_SIGNAL_KEYS.PET_PRESENT),
      ON,
    );
  });

  it('says no pet is in the litter box without one', () => {
    assert.deepEqual(
      flagOf(litterSignals(null), DEVICE_SIGNAL_KEYS.PET_PRESENT),
      OFF,
    );
  });

  it('says a pet is at the feeder while it eats', () => {
    assert.deepEqual(
      flagOf(feederSignals(1, null), DEVICE_SIGNAL_KEYS.PET_PRESENT),
      ON,
    );
  });

  it('tells the feeder dispensing apart from a pet eating', () => {
    const signals = feederSignals(null, 1);
    assert.deepEqual(
      [
        flagOf(signals, DEVICE_SIGNAL_KEYS.PET_PRESENT),
        flagOf(signals, DEVICE_SIGNAL_KEYS.DISPENSING),
      ],
      [OFF, ON],
    );
  });
});

describe('PetKit feeder sensors', () => {
  it("reads a D4H hopper's 0, 1 and 2 as empty, low and sufficient", () => {
    assert.deepEqual(
      [0, 1, 2].map((food) =>
        wordsOf(feederSensor('d4h', { food }, DEVICE_SIGNAL_KEYS.FEEDER_FILL)),
      ),
      [
        'devices.signals.values.food_empty',
        'devices.signals.values.food_low',
        'devices.signals.values.food_sufficient',
      ],
    );
  });

  it("shows each of a D4SH's hoppers in its own cell", () => {
    assert.deepEqual(
      wordsOf(
        feederSensor(
          'd4sh',
          { food1: 2, food2: 0 },
          DEVICE_SIGNAL_KEYS.FEEDER_FILL,
        ),
      ),
      [
        'devices.signals.values.food_sufficient',
        'devices.signals.values.food_empty',
      ],
    );
  });

  it('draws each D4SH hopper as a D4H draws the same reading', () => {
    const d4hFill = (food: number) =>
      feederSensor('d4h', { food }, DEVICE_SIGNAL_KEYS.FEEDER_FILL)?.display;
    const fill = feederSensor(
      'd4sh',
      { food1: 1, food2: 2 },
      DEVICE_SIGNAL_KEYS.FEEDER_FILL,
    );
    assert.deepEqual(
      fill?.display.kind === 'split'
        ? fill.display.cells.map((cell) => cell.display)
        : null,
      [d4hFill(1), d4hFill(2)],
    );
  });

  it('shows the battery the app shows while the feeder runs on it', () => {
    assert.deepEqual(
      feederSensor(
        'd4h',
        { pim: 2, batteryPower: 2 },
        DEVICE_SIGNAL_KEYS.BATTERY,
      )?.value,
      { kind: 'percent', value: 25 },
    );
  });

  it('shows no battery while the feeder is on mains', () => {
    assert.equal(
      feederSensor(
        'd4h',
        { pim: 1, batteryPower: 4 },
        DEVICE_SIGNAL_KEYS.BATTERY,
      ),
      undefined,
    );
  });

  it("counts down the desiccant's days", () => {
    assert.deepEqual(
      feederSensor(
        'd4h',
        { desiccantLeftDays: 4 },
        DEVICE_SIGNAL_KEYS.DESICCANT,
      )?.value,
      { kind: 'days', value: 4 },
    );
  });

  it('reports a blocked door as a door fault', () => {
    assert.deepEqual(
      flagOf(
        feeder('d4h', { errorCode: 'blk_d' }).getSignals(),
        DEVICE_SIGNAL_KEYS.DOOR_FAULT,
      ),
      ON,
    );
  });

  it('reports jammed food as a food jam', () => {
    assert.deepEqual(
      flagOf(
        feeder('d4h', { errorCode: 'blk_f' }).getSignals(),
        DEVICE_SIGNAL_KEYS.FOOD_JAM,
      ),
      ON,
    );
  });

  it('reports any other fault code as a device fault', () => {
    assert.deepEqual(
      flagOf(
        feeder('d4h', { errorCode: 'moto' }).getSignals(),
        DEVICE_SIGNAL_KEYS.DEVICE_FAULT,
      ),
      ON,
    );
  });

  it('shows the Wi-Fi signal it reports', () => {
    assert.deepEqual(
      feederSensor('d4h', { wifiRssi: -60 }, DEVICE_SIGNAL_KEYS.SIGNAL_STRENGTH)
        ?.value,
      { kind: 'number', value: -60, unit: 'dBm' },
    );
  });

  it('goes offline when the cloud says the feeder is', () => {
    assert.equal(feeder('d4h', { pim: 0 }).getStatus(), 'offline');
  });
});

describe('PetKit litter box sensors', () => {
  it('says the litter is low when the box lacks litter', () => {
    assert.equal(
      wordsOf(
        litterSensor(
          't6',
          { sandLack: true },
          DEVICE_SIGNAL_KEYS.LITTER_REMAINING,
        ),
      ),
      'devices.signals.values.litter_low',
    );
  });

  it('says the waste bin is full when the box does', () => {
    assert.equal(
      wordsOf(
        litterSensor(
          't6',
          { boxFull: true },
          DEVICE_SIGNAL_KEYS.WASTE_SINCE_SCOOP,
        ),
      ),
      'devices.signals.values.bin_full',
    );
  });

  it("reports a T5's waste bin missing when it is not in place", () => {
    assert.deepEqual(
      flagOf(
        litterBox('t5', { boxState: 0 }).getSignals(),
        DEVICE_SIGNAL_KEYS.BIN_MISSING,
      ),
      ON,
    );
  });

  it("says nothing of a T6's waste bin being missing", () => {
    assert.equal(
      litterSensor('t6', { boxState: 0 }, DEVICE_SIGNAL_KEYS.BIN_MISSING),
      undefined,
    );
  });

  it("counts down a T5's N50 deodorizer", () => {
    assert.deepEqual(
      litterSensor(
        't5',
        { deodorantLeftDays: 12, purificationLeftDays: 3 },
        DEVICE_SIGNAL_KEYS.DEODORIZER,
      )?.value,
      { kind: 'days', value: 12 },
    );
  });

  it("counts down a T6's N60 deodorizer", () => {
    assert.deepEqual(
      litterSensor(
        't6',
        { deodorantLeftDays: 12, purificationLeftDays: 3 },
        DEVICE_SIGNAL_KEYS.DEODORIZER,
      )?.value,
      { kind: 'days', value: 3 },
    );
  });
});
