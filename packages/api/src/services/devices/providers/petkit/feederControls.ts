import type { ActionDescriptor } from 'shared';

import type { RefilledHoppers } from '../../../../lib/petkit/index.ts';
import type { FeederState } from '../../../../lib/petkit/types/feeder.ts';
import { composeControlSurface } from '../../control/composeControlSurface.ts';
import type { ActionBinding, ControlSurface } from '../../control/types.ts';

/** What a PetKit feeder's controls read: its model, and the detail the cloud last sent. */
export interface FeederControlState {
  deviceType: string;
  detail: FeederState | null;
}

/** How one feeder's controls reach PetKit's cloud. */
export interface PetKitFeederWriter {
  markFoodAdded(hoppers: RefilledHoppers): Promise<void>;
  /** Reads the feeder again, so a write shows without waiting for the next poll. */
  refresh(): Promise<void>;
}

interface FoodAdded {
  hoppers: RefilledHoppers;
}

/** The app asks for a refill while a hopper reads 0 or 1. */
const needsFood = (value: number | null) => value === 0 || value === 1;

/**
 * The hoppers a refill clears, named as the app names them: a D4H's one
 * hopper as 3, and on a D4SH whichever hoppers ask for food, 3 for both.
 * Null while none does.
 */
function hoppersToRefill({
  deviceType,
  detail,
}: FeederControlState): RefilledHoppers | null {
  if (!detail) return null;
  if (deviceType === 'd4h') return needsFood(detail.food) ? 3 : null;
  if (deviceType !== 'd4sh') return null;
  const first = needsFood(detail.food1);
  const second = needsFood(detail.food2);
  if (first && second) return 3;
  if (first) return 1;
  if (second) return 2;
  return null;
}

/**
 * Tells the feeder its food was topped up. It cannot see a refill: a hopper
 * it reported empty stays empty until it is told.
 */
const foodRefilled: ActionBinding<FoodAdded, FeederControlState> = {
  key: 'food_refilled',
  descriptor: (state): ActionDescriptor => ({
    key: 'food_refilled',
    label: { i18n: 'devices.controls.actions.food_refilled' },
    args: {},
    confirm: false,
    available: hoppersToRefill(state) !== null,
    group: 'primary',
  }),
  encode: (_args, state) => [{ hoppers: hoppersToRefill(state) ?? 3 }],
};

/** A D4H or D4SH's controls. The cloud answers each write at once, so nothing waits on a confirmation. */
export function createFeederControlSurface(
  state: () => FeederControlState,
  writer: PetKitFeederWriter,
): ControlSurface {
  return composeControlSurface<FoodAdded, FeederControlState>({
    state,
    actions: [foodRefilled],
    channel: {
      async submit({ hoppers }) {
        await writer.markFoodAdded(hoppers);
        await writer.refresh().catch(() => {});
        return { status: 'applied' };
      },
    },
  });
}
