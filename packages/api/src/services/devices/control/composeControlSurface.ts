import type { ActionKey, KnownProcedureKey, SettingKey } from 'shared';

import type {
  Acceptance,
  ActionBinding,
  ProcedureBinding,
  Confirmer,
  ControlCommand,
  ControlSurface,
  RosterBinding,
  SettingBinding,
  Settlement,
  Submission,
  WriteChannel,
} from './types.ts';

/**
 * Thrown by a binding's `encode` for a value that fits its descriptor but
 * turns out unwritable once looked up, so it fails as `invalid` rather than
 * as a fault.
 */
export class InvalidControlValueError extends Error {
  override name = 'InvalidControlValueError';
}

const commandName = (command: ControlCommand) =>
  command.kind === 'facet'
    ? `${command.facet}/${command.externalPetId}`
    : command.key;

interface ControlSurfaceParts<W, S, R> {
  /** The provider's current state, handed to every binding. */
  state: () => S;
  settings?: readonly SettingBinding<W, S>[];
  actions?: readonly ActionBinding<W, S>[];
  procedures?: readonly ProcedureBinding<W, S>[];
  roster?: RosterBinding<W>;
  channel: WriteChannel<W, R>;
  /** Required as soon as the channel can answer `pending`. */
  confirmer?: Confirmer<R>;
  /**
   * Reads the device again once a write has ended, applied or not, so what it
   * changed shows without waiting for the next poll. A failed read is ignored:
   * the write's own outcome stands.
   */
  refresh?: () => Promise<void>;
}

/**
 * Build a controller's `ControlSurface` from its provider's parts. The
 * composer owns key lookup and turning a command's writes into one
 * submission; a binding only knows its own key.
 */
export function composeControlSurface<W, S, R = never>(
  parts: ControlSurfaceParts<W, S, R>,
): ControlSurface {
  const { roster } = parts;
  const settings = new Map<SettingKey, SettingBinding<W, S>>(
    (parts.settings ?? []).map((binding) => [binding.key, binding]),
  );
  const actions = new Map<ActionKey, ActionBinding<W, S>>(
    (parts.actions ?? []).map((binding) => [binding.key, binding]),
  );
  const procedures = new Map<KnownProcedureKey, ProcedureBinding<W, S>>(
    (parts.procedures ?? []).map((binding) => [binding.key, binding]),
  );

  const bindingFor = (command: ControlCommand) => {
    switch (command.kind) {
      case 'setting':
        return settings.get(command.key);
      case 'action':
        return actions.get(command.key);
      case 'procedure':
        return procedures.get(command.key);
      case 'facet':
        return roster;
    }
  };

  const encode = async (command: ControlCommand): Promise<W[] | null> => {
    const state = parts.state();
    switch (command.kind) {
      case 'setting':
        return (
          (await settings.get(command.key)?.encode(command.value, state)) ??
          null
        );
      case 'action':
        return actions.get(command.key)?.encode(command.args, state) ?? null;
      case 'procedure':
        return (
          procedures
            .get(command.key)
            ?.encode(command.step, command.inputs, state) ?? null
        );
      case 'facet':
        return roster?.encode(command) ?? null;
    }
  };

  const failure = (
    error: unknown,
  ): Extract<Settlement, { status: 'failed' }> => ({
    status: 'failed',
    reason: error instanceof InvalidControlValueError ? 'invalid' : 'unknown',
    message: error instanceof Error ? error.message : String(error),
  });

  /**
   * Send `writes` in order, stopping at the first refusal so a half-applied
   * command never looks like a whole one. A write the device has not
   * confirmed holds back the ones after it until it settles.
   */
  const run = async (writes: W[]): Promise<Submission> => {
    for (const [index, write] of writes.entries()) {
      let acceptance: Acceptance<R>;
      try {
        acceptance = await parts.channel.submit(write);
      } catch (error) {
        return failure(error);
      }
      if (acceptance.status === 'failed') return acceptance;
      if (acceptance.status === 'pending') {
        const { confirmer } = parts;
        if (!confirmer) {
          throw new Error('A channel answered pending with no confirmer');
        }
        const { ref } = acceptance;
        const rest = writes.slice(index + 1);
        return {
          status: 'pending',
          settle: async (signal): Promise<Settlement> => {
            const settlement = await confirmer.settle(ref, signal);
            if (settlement.status === 'failed' || rest.length === 0) {
              return settlement;
            }
            const next = await run(rest);
            return next.status === 'pending' ? next.settle(signal) : next;
          },
        };
      }
    }
    return { status: 'applied' };
  };

  const refreshQuietly = () => parts.refresh?.().catch(() => {});

  /** The submission, with the device read again once it has ended. */
  const afterRefresh = async (submission: Submission): Promise<Submission> => {
    if (submission.status !== 'pending') {
      await refreshQuietly();
      return submission;
    }
    return {
      status: 'pending',
      settle: async (signal) => {
        const settlement = await submission.settle(signal);
        await refreshQuietly();
        return settlement;
      },
    };
  };

  return {
    manifest() {
      const state = parts.state();
      return {
        settings: [...settings.values()].map((binding) =>
          binding.descriptor(state),
        ),
        actions: [...actions.values()].map((binding) =>
          binding.descriptor(state),
        ),
        procedures: [...procedures.values()].map((binding) =>
          binding.descriptor(state),
        ),
      };
    },

    readSettings() {
      const state = parts.state();
      return new Map(
        [...settings].map(([key, binding]) => [key, binding.read(state)]),
      );
    },

    validate(command) {
      if (command.kind !== 'setting') return null;
      return (
        settings.get(command.key)?.validate?.(command.value, parts.state()) ??
        null
      );
    },

    roster: roster && (() => roster.read()),

    async submit(command): Promise<Submission> {
      if (!bindingFor(command)) {
        return {
          status: 'failed',
          reason: 'invalid',
          message: `Unknown ${command.kind} ${commandName(command)}`,
        };
      }
      let writes: W[] | null;
      try {
        writes = await encode(command);
      } catch (error) {
        return failure(error);
      }
      return afterRefresh(await run(writes ?? []));
    },
  };
}
