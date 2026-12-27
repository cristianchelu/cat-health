import type {
  DeviceRosterEntry,
  DeviceRosterFacet,
  GetDeviceRosterResponseDTO,
  PetFacetKey,
} from 'shared';

import type { FacetPlan } from '../../services/roster/planRoster.ts';
import type {
  FacetReport,
  RosterReport,
} from '../../services/roster/RosterReconciler.ts';

function entryToDto<K extends PetFacetKey>(
  plan: FacetPlan<K>,
): DeviceRosterEntry {
  const entry: DeviceRosterEntry = {
    external_pet_id: plan.externalPetId,
    pet_id: plan.petId,
    desired: plan.desired,
    observed: plan.observed,
    op: plan.op,
  };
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
    remote_pets: report.remotePets.map((remote) => ({
      external_id: remote.externalId,
      name: remote.name,
      pet_id: remote.petId,
    })),
    facets: report.facets.map(facetToDto),
  };
}
