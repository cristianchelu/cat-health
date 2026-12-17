import type { ActionDescriptor } from 'shared';

import type { RefilledHoppers } from '../../../../lib/petkit/index.ts';
import type { FeederState } from '../../../../lib/petkit/types/feeder.ts';
import {
  composeControlSurface,
  InvalidControlValueError,
} from '../../control/composeControlSurface.ts';
import type { ActionBinding, ControlSurface } from '../../control/types.ts';
import { hopperSteps } from './petKitSignals.ts';

/** What a PetKit feeder's controls read: its model, and the detail the cloud last sent. */
export interface FeederControlState {
  deviceType: string;
  detail: FeederState | null;
}

/** How one feeder's controls reach PetKit's cloud. */
export interface PetKitFeederWriter {
  markFoodAdded(hoppers: RefilledHoppers): Promise<void>;
  /** Reads the feeder's detail again. */
  refresh(): Promise<void>;
}

interface FoodAdded {
  hoppers: RefilledHoppers;
}

/**
 * The hoppers a refill clears, named as the app names them: the one hopper of
 * a single-hopper feeder as 3, and on a dual feeder whichever hoppers read
 * empty or low, 3 for both. Null while none does.
 */
function hoppersToRefill({
  deviceType,
  detail,
}: FeederControlState): RefilledHoppers | null {
  const steps = detail ? hopperSteps(deviceType, detail) : null;
  if (!steps) return null;
  const [first, second] = steps.map((step) => step < 2);
  if (second === undefined) return first ? 3 : null;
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
  encode: (_args, state) => {
    const hoppers = hoppersToRefill(state);
    if (hoppers === null) {
      throw new InvalidControlValueError('no hopper is asking for food');
    }
    return [{ hoppers }];
  },
};

/** A D4H or D4SH's controls. */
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
        return { status: 'applied' };
      },
    },
    refresh: () => writer.refresh(),
  });
}
