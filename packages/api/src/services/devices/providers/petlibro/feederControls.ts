import type { ActionDescriptor } from 'shared';

import {
  composeControlSurface,
  InvalidControlValueError,
} from '../../control/composeControlSurface.ts';
import type {
  Acceptance,
  ActionBinding,
  ControlSurface,
} from '../../control/types.ts';
import { PetLibroCode } from './constants.ts';
import { PetLibroClientError } from './PetLibroClient.ts';
import type {
  PetLibroDataRealInfo,
  PetLibroRealInfo,
} from './petlibroSchemas.ts';

/** What a PETLIBRO feeder's controls read: its last `realInfo`, data side included, and whether it weighs. */
export interface FeederControlState {
  real: PetLibroRealInfo;
  data: PetLibroDataRealInfo;
  weighs: boolean;
}

/** How one feeder's controls reach PETLIBRO's cloud. */
export interface PetLibroFeederWriter {
  feed(portions: number): Promise<void>;
  resetDesiccant(): Promise<void>;
  clearBowlWeight(): Promise<void>;
  /** Reads the feeder's live state again. */
  refresh(): Promise<void>;
}

type FeederWrite =
  | { kind: 'feed'; portions: number }
  | { kind: 'desiccant' }
  | { kind: 'tare' };

/** The bowl layouts the cloud tares as one bowl (PETLIBRO API specification). */
const SINGLE_BOWL_MODES: ReadonlySet<string> = new Set([
  'SINGLE_BOWL',
  'SPECIAL_PET_SINGLE_BOWL',
]);

/**
 * The portions one command may ask for: up to the most the feeder says one
 * command dispenses, or just one from a feeder that does not say.
 */
function portionChoices(real: PetLibroRealInfo): number[] {
  const most = Math.max(1, Math.floor(real.maxGrainOut ?? 1));
  return Array.from({ length: most }, (_, index) => index + 1);
}

/** Dispenses a few portions now. A jammed outlet would only fail it. */
const feed: ActionBinding<FeederWrite, FeederControlState> = {
  key: 'feed',
  descriptor: ({ real }): ActionDescriptor => ({
    key: 'feed',
    label: { i18n: 'devices.controls.actions.feed' },
    args: {
      portions: {
        kind: 'enum',
        options: portionChoices(real).map((portions) => ({
          value: String(portions),
          label: {
            i18n: 'devices.controls.args.feed.portions',
            count: portions,
          },
        })),
      },
    },
    confirm: false,
    available: real.grainOutletState !== false,
    group: 'primary',
  }),
  encode: (args, { real }) => {
    const portions = portionChoices(real).find(
      (choice) => String(choice) === args.portions,
    );
    if (portions === undefined) {
      throw new InvalidControlValueError(
        `${String(args.portions)} portions is more than this feeder dispenses at once`,
      );
    }
    return [{ kind: 'feed', portions }];
  },
};

/** Starts the desiccant countdown again, for a feeder that keeps one. */
const desiccantReplaced: ActionBinding<FeederWrite, FeederControlState> = {
  key: 'desiccant_replaced',
  descriptor: ({ real }): ActionDescriptor => ({
    key: 'desiccant_replaced',
    label: { i18n: 'devices.controls.actions.desiccant_replaced' },
    args: {},
    confirm: false,
    available: real.remainingDesiccantDays != null,
    group: 'primary',
  }),
  encode: () => [{ kind: 'desiccant' }],
};

/**
 * Zeroes the bowl's scale. Only a single bowl is offered: the specification
 * shows the cloud taring `SINGLE` and nothing else.
 */
const tare: ActionBinding<FeederWrite, FeederControlState> = {
  key: 'tare',
  descriptor: ({ data, weighs }): ActionDescriptor => ({
    key: 'tare',
    label: { i18n: 'devices.controls.actions.tare' },
    args: {},
    confirm: false,
    available:
      weighs && data.bowlMode != null && SINGLE_BOWL_MODES.has(data.bowlMode),
    group: 'primary',
  }),
  encode: () => [{ kind: 'tare' }],
};

/** A refusal the device answered, as a failed write; anything else is thrown on. */
function refusal(error: unknown): Acceptance<never> {
  if (
    error instanceof PetLibroClientError &&
    (error.code === PetLibroCode.DEVICE_SERVICE_CALL_ERROR ||
      error.code === PetLibroCode.DEVICE_PROPERTY_SET_ERROR)
  ) {
    return { status: 'failed', reason: 'rejected', message: error.message };
  }
  throw error;
}

/** A PETLIBRO feeder's controls. */
export function createFeederControlSurface(
  state: () => FeederControlState,
  writer: PetLibroFeederWriter,
): ControlSurface {
  const send = (write: FeederWrite): Promise<void> => {
    switch (write.kind) {
      case 'feed':
        return writer.feed(write.portions);
      case 'desiccant':
        return writer.resetDesiccant();
      case 'tare':
        return writer.clearBowlWeight();
    }
  };

  return composeControlSurface<FeederWrite, FeederControlState>({
    state,
    actions: [feed, desiccantReplaced, tare],
    channel: {
      async submit(write) {
        try {
          await send(write);
        } catch (error) {
          return refusal(error);
        }
        return { status: 'applied' };
      },
    },
    refresh: () => writer.refresh(),
  });
}
