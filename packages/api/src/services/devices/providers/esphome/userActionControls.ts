import {
  ServiceArgType,
  type EspHomeClient,
  type ExecuteServiceArgumentValue,
  type ServiceArgument,
  type ServiceCallResult,
  type ServiceEntity,
} from 'esphome-client';
import type { ControlValueType, DeviceControlKey } from 'shared';

import type {
  Acceptance,
  ActionBinding,
  WriteChannel,
} from '../../control/types.ts';

/** One call to a user-defined action, with its arguments in declared order. */
export interface UserActionWrite {
  type: 'action';
  name: string;
  args: ExecuteServiceArgumentValue[];
}

/**
 * How long a call that asked for an answer waits for it. Just past the
 * device's own 30 s, after which it drops the call and never answers.
 */
export const USER_ACTION_ANSWER_TIMEOUT_MS = 35_000;

/**
 * Whether an action answers a call that carries a call id. It is read from
 * the action's own listing, where ESPHome's `SupportsResponseType` none (0)
 * is also what firmware predating answers reads as.
 */
export const answersCalls = (service: ServiceEntity): boolean =>
  service.supportsResponse !== 0;

/** Whether an action's answer can carry data: `optional` (1) or `only` (2). */
export const answersWithData = (service: ServiceEntity): boolean =>
  service.supportsResponse === 1 || service.supportsResponse === 2;

/** Argument types a control can collect and validate; the rest have no value type. */
const ARG_VALUE_TYPES: Partial<Record<ServiceArgType, ControlValueType>> = {
  [ServiceArgType.BOOL]: { kind: 'boolean' },
  [ServiceArgType.INT]: { kind: 'number', step: 1 },
  [ServiceArgType.FLOAT]: { kind: 'number' },
};

function encodeArg(
  arg: ServiceArgument,
  value: unknown,
): ExecuteServiceArgumentValue {
  switch (arg.type) {
    case ServiceArgType.BOOL:
      return { boolValue: value === true };
    case ServiceArgType.INT:
      return { intValue: Number(value) };
    default:
      return { floatValue: Number(value) };
  }
}

/** `calibration_tare` → "Calibration tare": the name is all a listing carries. */
const labelOf = (name: string) => {
  const words = name.replace(/_/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/**
 * An action per user-defined action whose arguments all have a value type,
 * under `dev:action.<name>`. One taking a string or an array has nothing to
 * collect its arguments with, so it is left out, as is one a procedure has
 * `claimed`.
 */
export function buildUserActionBindings<S>(
  services: Iterable<ServiceEntity>,
  claimed: ReadonlySet<string> = new Set(),
): ActionBinding<UserActionWrite, S>[] {
  const bindings: ActionBinding<UserActionWrite, S>[] = [];
  for (const service of services) {
    if (claimed.has(service.name)) continue;
    const args: Record<string, ControlValueType> = {};
    for (const arg of service.args) {
      const type = ARG_VALUE_TYPES[arg.type];
      if (type) args[arg.name] = type;
    }
    if (Object.keys(args).length !== service.args.length) continue;
    const key: DeviceControlKey = `dev:action.${service.name}`;
    bindings.push({
      key,
      descriptor: () => ({
        key,
        label: { text: labelOf(service.name) },
        args,
        // Firmware can do anything in an action, and says nothing about what.
        confirm: true,
        available: true,
        group: 'config',
      }),
      encode: (values) => [
        {
          type: 'action',
          name: service.name,
          args: service.args.map((arg) => encodeArg(arg, values[arg.name])),
        },
      ],
    });
  }
  return bindings;
}

type UserActionClient = Pick<EspHomeClient, 'on' | 'services'>;

interface CallOptions {
  /** Ask for the action's data too, not only whether it succeeded. */
  returnResponse?: boolean;
  timeoutMs?: number;
}

export type CallOutcome =
  | { status: 'answered'; result: ServiceCallResult }
  | { status: 'offline' | 'timeout' };

/** Calls one action that answers, and resolves on its answer. */
export type UserActionCaller = (
  service: ServiceEntity,
  args: ExecuteServiceArgumentValue[],
  options?: CallOptions,
) => Promise<CallOutcome>;

/**
 * A client's caller. It hands out the call ids answers are matched by, so a
 * client gets one, shared by everything that calls its actions.
 */
export function createUserActionCaller(
  client: UserActionClient,
): UserActionCaller {
  let lastCallId = 0;
  const nextCallId = () => {
    // A device tracks no call whose id is 0, so the counter skips it.
    lastCallId = (lastCallId % 0xffff_ffff) + 1;
    return lastCallId;
  };

  return (
    service,
    args,
    { returnResponse = false, timeoutMs = USER_ACTION_ANSWER_TIMEOUT_MS } = {},
  ) => {
    const callId = nextCallId();
    return new Promise((resolve) => {
      const settle = (outcome: CallOutcome) => {
        clearTimeout(timer);
        answers[Symbol.dispose]();
        disconnects[Symbol.dispose]();
        resolve(outcome);
      };
      const answers = client.on('serviceCallResult', (result) => {
        if (result.callId === callId) settle({ status: 'answered', result });
      });
      const disconnects = client.on('disconnect', () =>
        settle({ status: 'offline' }),
      );
      const timer = setTimeout(() => settle({ status: 'timeout' }), timeoutMs);
      client.services.execute(service.key, args, { callId, returnResponse });
    });
  };
}

/**
 * Calls user-defined actions. One that declares it answers settles on its
 * answer. One that does not is sent without a call id and counts as applied
 * once sent, as a button does.
 */
export function createUserActionChannel(
  client: UserActionClient,
  call: UserActionCaller,
): WriteChannel<UserActionWrite> {
  return {
    async submit(write): Promise<Acceptance<never>> {
      const service = client.services
        .list()
        .find((candidate) => candidate.name === write.name);
      if (!service) {
        return {
          status: 'failed',
          reason: 'rejected',
          message: `The device has no action ${write.name}`,
        };
      }
      if (!answersCalls(service)) {
        client.services.execute(service.key, write.args);
        return { status: 'applied' };
      }
      return acceptanceOf(await call(service, write.args));
    },
  };
}

function acceptanceOf(outcome: CallOutcome): Acceptance<never> {
  switch (outcome.status) {
    case 'offline':
      return { status: 'failed', reason: 'offline' };
    case 'timeout':
      return {
        status: 'failed',
        reason: 'timeout',
        message: 'The device did not answer',
      };
    case 'answered':
      return outcome.result.success
        ? { status: 'applied' }
        : {
            status: 'failed',
            reason: 'rejected',
            message: outcome.result.errorMessage || undefined,
          };
  }
}
