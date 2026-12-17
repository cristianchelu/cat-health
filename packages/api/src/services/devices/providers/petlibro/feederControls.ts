import { KNOWN_ACTIONS, type ActionDescriptor } from 'shared';

import { composeControlSurface } from '../../control/composeControlSurface.ts';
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
  /** Reads the feeder again, so a write shows without waiting for the next poll. */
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

type Portions = (typeof KNOWN_ACTIONS)['feed']['portions'][number];

/** Dispenses a few portions now. A jammed outlet would only fail it. */
const feed: ActionBinding<FeederWrite, FeederControlState> = {
  key: 'feed',
  descriptor: ({ real }): ActionDescriptor => ({
    key: 'feed',
    label: { i18n: 'devices.controls.actions.feed' },
    args: {
      portions: {
        kind: 'enum',
        options: KNOWN_ACTIONS.feed.portions.map((portions: Portions) => ({
          value: portions,
          label: { i18n: `devices.controls.args.feed.portions.${portions}` },
        })),
      },
    },
    confirm: false,
    available: real.online !== false && real.grainOutletState !== false,
    group: 'primary',
  }),
  encode: (args) => {
    const portions = KNOWN_ACTIONS.feed.portions.find(
      (option) => option === args.portions,
    );
    return [{ kind: 'feed', portions: Number(portions ?? '1') }];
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

/** A PETLIBRO feeder's controls. The cloud answers each write at once, so nothing waits on a confirmation. */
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
        await writer.refresh().catch(() => {});
        return { status: 'applied' };
      },
    },
  });
}
