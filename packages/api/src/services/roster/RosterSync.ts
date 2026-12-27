import type { Kysely } from 'kysely';

import type { Database } from '../../database/index.ts';
import type { AccountOverrides } from '../devices/accountOverrides.ts';
import type { EventBus } from '../devices/EventBus.ts';
import { PassLoop } from '../devices/PassLoop.ts';
import type {
  RosterReconciler,
  RosterWriteResult,
} from './RosterReconciler.ts';

interface LinkedDeviceRow {
  id: number;
  name: string;
}

/**
 * Reconciles every device with links of its own whenever the record may have
 * moved. Links kept on an account are left out: they were made to read a
 * cloud's visits, not to agree to writes. So are accounts this install's
 * overrides switch off: two installs syncing one device keep overwriting each
 * other.
 */
export class RosterSync {
  private readonly db: Kysely<Database>;
  private readonly reconciler: Pick<RosterReconciler, 'reconcile'>;
  private readonly loop: PassLoop;
  private readonly switchedOff: number[];

  constructor(deps: {
    db: Kysely<Database>;
    eventBus: EventBus;
    reconciler: Pick<RosterReconciler, 'reconcile'>;
    accountOverrides?: AccountOverrides;
  }) {
    this.db = deps.db;
    this.reconciler = deps.reconciler;
    this.switchedOff = Object.entries(deps.accountOverrides ?? {})
      .filter(([, override]) => override.pet_sync === false)
      .map(([accountId]) => Number(accountId));
    this.loop = new PassLoop({
      eventBus: deps.eventBus,
      pass: () => this.pass(),
      onFailure: (error) => console.error('Pet sync failed:', error),
    });
  }

  start(): void {
    this.loop.start();
  }

  stop(): Promise<void> {
    return this.loop.stop();
  }

  private async pass(): Promise<void> {
    const devices = await this.db
      .selectFrom('device')
      .select(['id', 'name'])
      .where('id', 'in', (eb) =>
        eb.selectFrom('device_pet_link').select('device_id'),
      )
      .where('provider_account_id', 'not in', this.switchedOff)
      .execute();
    await Promise.all(devices.map((device) => this.sync(device)));
  }

  /** A write that failed is tried again by the next pass, a minute away at most. */
  private async sync(device: LinkedDeviceRow): Promise<void> {
    try {
      const result = await this.reconciler.reconcile(device.id);
      if (!result.ok) return;
      for (const write of result.value.writes) logWrite(device, write);
    } catch (error) {
      console.error(`Pet sync failed for ${device.name}:`, error);
    }
  }
}

function logWrite(
  device: LinkedDeviceRow,
  { command, settlement }: RosterWriteResult,
): void {
  const what = `${device.name}: ${command.facet} of pet ${command.externalPetId} to ${command.value ?? 'none'}`;
  if (settlement.status === 'applied') {
    console.log(`Pet sync set ${what}`);
    return;
  }
  console.warn(
    `Pet sync could not set ${what} (${settlement.reason}${settlement.message ? `: ${settlement.message}` : ''})`,
  );
}
