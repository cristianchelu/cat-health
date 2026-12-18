import type { Kysely } from 'kysely';
import type { PetFacetKey, PetLinkScope } from 'shared';

import type { Database } from '../../database/index.ts';
import { attributionCandidatesAt } from '../events/petPresence.ts';
import type {
  ControlResult,
  DeviceControl,
} from '../devices/control/DeviceControl.ts';
import type {
  FacetCommand,
  FacetTypes,
  RosterView,
  Settlement,
} from '../devices/control/types.ts';
import type { DeviceIntegrationContext } from '../devices/types.ts';
import { weightFacet } from './facets.ts';
import { type FacetPlan, planFacet } from './planRoster.ts';
import { loadLinkedDevice, loadRosterLinks } from './rosterLinks.ts';

/** One facet's plan for a device, with what the device declared for it. */
export type FacetReport = {
  [K in PetFacetKey]: {
    key: K;
    descriptor: FacetTypes[K]['descriptor'];
    plans: FacetPlan<K>[];
  };
}[PetFacetKey];

export interface RosterReport {
  linkScope: PetLinkScope;
  busy: boolean;
  remotePets: { externalId: string; petId: number | null }[];
  facets: FacetReport[];
}

export interface RosterWriteResult {
  facet: PetFacetKey;
  externalPetId: string;
  op: 'set' | 'clear';
  settlement: Settlement;
}

export type ReconcileOutcome =
  | { status: 'deferred'; reason: 'busy' }
  | { status: 'done'; writes: RosterWriteResult[] };

/**
 * Keeps the pet facts a device holds in step with the household record. It
 * reads what each device should hold from the event log, compares it with
 * what the device reports, and writes only the difference through
 * `DeviceControl`. Nothing about a device's roster is stored but its links.
 */
export class RosterReconciler {
  private readonly db: Kysely<Database>;
  private readonly control: DeviceControl;
  private readonly context: Pick<DeviceIntegrationContext, 'getProviders'>;
  private readonly inFlight = new Map<
    number,
    Promise<ControlResult<ReconcileOutcome>>
  >();

  constructor(deps: {
    db: Kysely<Database>;
    control: DeviceControl;
    context: Pick<DeviceIntegrationContext, 'getProviders'>;
  }) {
    this.db = deps.db;
    this.control = deps.control;
    this.context = deps.context;
  }

  /** What a reconcile would do now. Writes nothing. */
  async plan(deviceId: number): Promise<ControlResult<RosterReport>> {
    const [view, device] = await Promise.all([
      this.control.readRoster(deviceId),
      loadLinkedDevice(this.db, this.context.getProviders(), deviceId),
    ]);
    if (!view.ok) return view;
    if (!device) return { ok: false, reason: 'missing' };

    const links = await loadRosterLinks(this.db, device);
    const now = new Date();
    const [members, weights] = await Promise.all([
      attributionCandidatesAt(
        this.db,
        links.map((link) => link.petId),
        now,
      ),
      weightFacet.desired(this.db, now),
    ]);

    const facets: FacetReport[] = [];
    const weight = view.value.facets.weight;
    if (weight) {
      facets.push({
        key: 'weight',
        descriptor: weight.descriptor,
        plans: planFacet({
          facet: weightFacet,
          view: weight,
          remotePets: view.value.remotePets,
          links,
          members,
          desired: weights,
        }),
      });
    }

    return {
      ok: true,
      value: {
        linkScope: device.scope,
        busy: isBusy(view.value),
        remotePets: view.value.remotePets.map((externalId) => ({
          externalId,
          petId:
            links.find((link) => link.externalPetId === externalId)?.petId ??
            null,
        })),
        facets,
      },
    };
  }

  /**
   * Plan, then write every value the device lacks. A device busy with
   * something a write would change is left alone. Overlapping calls for one
   * device share one run.
   */
  reconcile(deviceId: number): Promise<ControlResult<ReconcileOutcome>> {
    const running = this.inFlight.get(deviceId);
    if (running) return running;
    const run = this.run(deviceId).finally(() =>
      this.inFlight.delete(deviceId),
    );
    this.inFlight.set(deviceId, run);
    return run;
  }

  private async run(
    deviceId: number,
  ): Promise<ControlResult<ReconcileOutcome>> {
    const planned = await this.plan(deviceId);
    if (!planned.ok) return planned;
    const report = planned.value;
    if (report.busy) {
      return { ok: true, value: { status: 'deferred', reason: 'busy' } };
    }

    const writes: RosterWriteResult[] = [];
    for (const command of report.facets.flatMap(commandsFor)) {
      const result = await this.control.writeFacet(deviceId, command);
      writes.push({
        facet: command.facet,
        externalPetId: command.externalPetId,
        op: command.value === null ? 'clear' : 'set',
        settlement: settlementOf(result),
      });
    }
    return { ok: true, value: { status: 'done', writes } };
  }
}

const isBusy = (view: RosterView) =>
  Object.values(view.facets).some((facet) => facet.busy);

/** The writes a facet's plan calls for, in link order. */
function commandsFor(report: FacetReport): FacetCommand[] {
  switch (report.key) {
    case 'weight':
      return report.plans.flatMap((plan): FacetCommand[] => {
        if (plan.op === 'set' && plan.desired !== null) {
          return [
            {
              kind: 'facet',
              facet: 'weight',
              externalPetId: plan.externalPetId,
              value: plan.desired,
            },
          ];
        }
        if (plan.op === 'clear') {
          return [
            {
              kind: 'facet',
              facet: 'weight',
              externalPetId: plan.externalPetId,
              value: null,
            },
          ];
        }
        return [];
      });
  }
}

/** A write `DeviceControl` refused before sending counts as failed too. */
function settlementOf(result: ControlResult<Settlement>): Settlement {
  if (result.ok) return result.value;
  switch (result.reason) {
    case 'invalid':
      return { status: 'failed', reason: 'invalid', message: result.message };
    case 'offline':
      return { status: 'failed', reason: 'offline' };
    case 'unknown_key':
      return { status: 'failed', reason: 'rejected', message: result.message };
    default:
      return { status: 'failed', reason: 'unknown', message: result.reason };
  }
}
