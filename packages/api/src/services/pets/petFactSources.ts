import type { DeviceType, PetFactGroup } from 'shared';
import type { DeviceWeighIn } from '../events/latestWeighIns.ts';
import type { TargetsInEffect } from '../nutrition/intakeTargets.ts';

/** null: nothing feeds the group. Otherwise the devices that do; empty when it comes from the record itself. */
export type PetFactSources = Record<
  PetFactGroup,
  { deviceIds: number[] } | null
>;

/** What `resolvePetFactSources` reads about one pet. */
export interface PetFactInputs {
  hasAvatar: boolean;
  latestWeighIn: Pick<DeviceWeighIn, 'deviceId'> | undefined;
  targets: Pick<TargetsInEffect, 'food' | 'water'>;
  /** The household's devices that `isDeviceReachable` accepts. */
  reachableDevices: readonly { id: number; type: DeviceType }[];
  /** Whether a drink, or a meal, has ever been recorded for the pet. */
  onRecord: { water: boolean; food: boolean };
}

type ReachableDevices = PetFactInputs['reachableDevices'];

const idsOfType = (devices: ReachableDevices, type: DeviceType): number[] =>
  devices.filter((device) => device.type === type).map((device) => device.id);

/**
 * Intake has a source while it is tracked and something can report it: a
 * reachable device of the kind that measures it, or a record already there,
 * which is how a household that logs by hand has one. Tracking alone is not
 * enough, because it is on by default for a pet nobody feeds through a scale.
 */
function intakeSources(
  tracked: boolean,
  onRecord: boolean,
  deviceIds: number[],
): { deviceIds: number[] } | null {
  if (!tracked) return null;
  if (deviceIds.length === 0 && !onRecord) return null;
  return { deviceIds };
}

function weightSources(
  latestWeighIn: PetFactInputs['latestWeighIn'],
): PetFactSources['weight'] {
  if (!latestWeighIn) return null;
  if (latestWeighIn.deviceId == null) return { deviceIds: [] };
  return { deviceIds: [latestWeighIn.deviceId] };
}

/**
 * Whether a pet has something that can feed each fact group, and which devices
 * do. Presence is always on record and weight needs one weigh-in. Intake is
 * `intakeSources`' call. A litterbox, a fountain and a feeder each serve every
 * pet in the household, so any reachable one counts for all of them.
 */
export function resolvePetFactSources(inputs: PetFactInputs): PetFactSources {
  const { hasAvatar, latestWeighIn, targets, reachableDevices, onRecord } =
    inputs;
  const litterboxIds = idsOfType(reachableDevices, 'litterbox');

  return {
    presence: { deviceIds: [] },
    weight: weightSources(latestWeighIn),
    litterbox: litterboxIds.length > 0 ? { deviceIds: litterboxIds } : null,
    water: intakeSources(
      targets.water.tracked,
      onRecord.water,
      idsOfType(reachableDevices, 'water_fountain'),
    ),
    food: intakeSources(
      targets.food.tracked,
      onRecord.food,
      idsOfType(reachableDevices, 'feeder'),
    ),
    photo: hasAvatar ? { deviceIds: [] } : null,
  };
}
