import type {
  DeviceRosterEntry,
  DeviceRosterFacet,
  GetDeviceRosterResponseDTO,
  PetFacetKey,
  ReconcileDeviceRosterResponseDTO,
  RosterWrite,
} from 'shared';

import type { FacetPlan } from '../../services/roster/planRoster.ts';
import type {
  FacetReport,
  ReconcileOutcome,
  RosterReport,
  RosterWriteResult,
} from '../../services/roster/RosterReconciler.ts';

function entryToDto<K extends PetFacetKey>(
  plan: FacetPlan<K>,
): DeviceRosterEntry {
  const entry: DeviceRosterEntry = {
    external_pet_id: plan.externalPetId,
    pet_id: plan.petId,
    desired: plan.desired,
    op: plan.op,
  };
  if (plan.observed !== undefined) entry.observed = plan.observed;
  if (plan.op === 'hold') entry.hold_reason = plan.reason;
  if (plan.closeTo.length > 0) entry.close_to = plan.closeTo;
  return entry;
}

function facetToDto(report: FacetReport): DeviceRosterFacet {
  return {
    descriptor: report.descriptor,
    entries: report.plans.map(entryToDto),
  };
}

export function rosterToDto(report: RosterReport): GetDeviceRosterResponseDTO {
  return {
    link_scope: report.linkScope,
    busy: report.busy,
    remote_pets: report.remotePets.map((remote) => ({
      external_id: remote.externalId,
      pet_id: remote.petId,
    })),
    facets: report.facets.map(facetToDto),
  };
}

function writeToDto(write: RosterWriteResult): RosterWrite {
  const dto: RosterWrite = {
    facet: write.facet,
    external_pet_id: write.externalPetId,
    op: write.op,
    status: write.settlement.status,
  };
  if (write.settlement.status === 'failed') {
    dto.reason = write.settlement.reason;
    if (write.settlement.message) dto.message = write.settlement.message;
  }
  return dto;
}

export function reconcileToDto(
  outcome: ReconcileOutcome,
): ReconcileDeviceRosterResponseDTO {
  if (outcome.status === 'deferred') return outcome;
  return { status: 'done', writes: outcome.writes.map(writeToDto) };
}
