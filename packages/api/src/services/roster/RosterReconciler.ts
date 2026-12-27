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
  remotePets: { externalId: string; name: string; petId: number | null }[];
  facets: FacetReport[];
}

export interface RosterWriteResult {
  command: FacetCommand;
  settlement: Settlement;
}

export interface ReconcileOutcome {
  writes: RosterWriteResult[];
}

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
    const petIds = links.map((link) => link.petId);
    const now = new Date();
    const [members, weights] = await Promise.all([
      attributionCandidatesAt(this.db, petIds, now),
      weightFacet.desired(this.db, petIds, now),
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
          remotePets: view.value.remotePets.map((pet) => pet.id),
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
        remotePets: view.value.remotePets.map((pet) => ({
          externalId: pet.id,
          name: pet.name,
          petId:
            links.find((link) => link.externalPetId === pet.id)?.petId ?? null,
        })),
        facets,
      },
    };
  }

  /** Plan, then write every value the device lacks. */
  async reconcile(deviceId: number): Promise<ControlResult<ReconcileOutcome>> {
    const planned = await this.plan(deviceId);
    if (!planned.ok) return planned;

    const writes: RosterWriteResult[] = [];
    for (const command of planned.value.facets.flatMap(commandsFor)) {
      const settlement = await this.control.writeFacet(deviceId, command);
      writes.push({ command, settlement });
    }
    return { ok: true, value: { writes } };
  }
}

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
