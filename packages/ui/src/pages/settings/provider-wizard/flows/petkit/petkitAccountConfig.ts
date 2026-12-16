import { getStringValue, isRecord } from '@/lib/utils';

/**
 * Pure helpers for the PetKit account config. Provider-scoped by design:
 * per AGENTS.md only provider modules may read account-config internals.
 *
 * User-supplied values only — credentials and pet links. Session tokens and
 * ingest cursors live in runtime_state and never reach the client.
 */

export type PetKitConfigFormValues = {
  username: string;
  password: string;
};

export const petkitDefaultConfigValues: PetKitConfigFormValues = {
  username: '',
  password: '',
};

/**
 * Never throws. Accounts predating validation can be missing a password, and
 * they still have to open in the form rather than blowing up the page.
 */
export function petkitToFormValues(config: unknown): PetKitConfigFormValues {
  if (!isRecord(config)) return { ...petkitDefaultConfigValues };
  return {
    username: getStringValue(config, 'username') ?? '',
    password: getStringValue(config, 'password') ?? '',
  };
}

export function petkitToConfig(
  values: Record<string, unknown>,
): Record<string, unknown> {
  return {
    username: (getStringValue(values, 'username') ?? '').trim(),
    password: getStringValue(values, 'password') ?? '',
  };
}

/** Short identity line for the providers listing. */
export function petkitAccountIdentity(config: unknown): string | undefined {
  if (!isRecord(config)) return undefined;
  return getStringValue(config, 'username') || undefined;
}
