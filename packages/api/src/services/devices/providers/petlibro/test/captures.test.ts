import assert from 'node:assert/strict';
import { afterEach, describe, it, mock } from 'node:test';

import { ProviderPermanentError } from '../../../providerFailure.ts';
import { discoverPetLibroDevices, remotePetsFromCloud } from '../discovery.ts';
import { PetLibroClient } from '../PetLibroClient.ts';
import { dispensesFromRecords, gramsPerPortion } from '../workRecords.ts';
import type { SkippedItem } from '../../../../../lib/responseShape.ts';
import {
  REPLAY_FEEDER_SN,
  REPLAY_VISION_FEEDER_SN,
  createPetLibroReplayCloud,
} from './replayCloud.ts';

const NOW = Date.UTC(2026, 11, 16, 12);
const DAY = 86_400_000;

/** A client on the replay cloud, collecting what it skips. */
function replayClient() {
  const cloud = createPetLibroReplayCloud({ now: () => NOW });
  mock.method(globalThis, 'fetch', cloud.fetchImpl);
  const skipped: SkippedItem[] = [];
  const client = new PetLibroClient({
    email: 'cat@example.com',
    password: 'secret',
    region: 'US',
    timeZone: 'UTC',
    retryBaseDelayMs: 0,
    onItemSkipped: (item) => skipped.push(item),
  });
  return { cloud, client, skipped };
}

describe('PetLibro captured replies', () => {
  afterEach(() => mock.restoreAll());

  it('offers every captured device for registration', async () => {
    const { client, skipped } = replayClient();

    const offered = discoverPetLibroDevices(await client.listDevices());

    assert.deepEqual(
      offered.map((device) => [device.name, device.type]),
      [
        ['Hallway feeder', 'feeder'],
        ['Study feeder', 'feeder'],
        ['Kitchen fountain', 'water_fountain'],
        ['Bathroom litter box', 'litterbox'],
      ],
    );
    assert.deepEqual(skipped, []);
  });

  it('reads every captured device as online', async () => {
    const { cloud, client } = replayClient();

    const online = await Promise.all(
      cloud.serials.map(async (sn) => (await client.realInfo(sn)).online),
    );

    assert.deepEqual(online, [true, true, true, true]);
  });

  it('reads the captured dispense out of the work records', async () => {
    const { client, skipped } = replayClient();

    const records = await client.dispensesBetween(
      REPLAY_FEEDER_SN,
      NOW - DAY,
      NOW,
    );

    assert.deepEqual(
      dispensesFromRecords(records).map((dispense) => dispense.portions),
      [1],
    );
    assert.deepEqual(skipped, []);
  });

  it("reads the Granary 2 Vision's documented portion weight", async () => {
    const { client } = replayClient();

    const info = await client.dataRealInfo(REPLAY_VISION_FEEDER_SN);

    assert.equal(gramsPerPortion(undefined, info.portionToGramRatio).grams, 8);
  });

  it('reads the captured pets with their tags', async () => {
    const { client, skipped } = replayClient();

    const pets = remotePetsFromCloud(await client.listPets());

    assert.deepEqual(
      pets.map((pet) => [pet.name, pet.metadata]),
      [
        ['Pixel', { rfid: '000000000000001' }],
        ['Biscuit', { rfid: '000000000000002' }],
      ],
    );
    assert.deepEqual(skipped, []);
  });

  it('stops at the captured login refusal', async () => {
    const { cloud, client } = replayClient();
    cloud.setRefusingLogin(true);

    await assert.rejects(client.login(), ProviderPermanentError);
  });
});
