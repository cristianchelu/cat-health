import { getStringValue, isRecord } from '@/lib/utils';

/**
 * Pure helpers for the SurePet account config: credentials and pet links.
 * Tokens, household ids and sync cursors live server-side and never reach the
 * client.
 */

export type SurePetConfigFormValues = {
  email: string;
  password: string;
};

export const surepetDefaultConfigValues: SurePetConfigFormValues = {
  email: '',
  password: '',
};

/** An account predating validation can lack a password; see `toFormValues`. */
export function surepetToFormValues(config: unknown): SurePetConfigFormValues {
  if (!isRecord(config)) return { ...surepetDefaultConfigValues };
  return {
    email: getStringValue(config, 'email') ?? '',
    password: getStringValue(config, 'password') ?? '',
  };
}

export function surepetToConfig(
  values: Record<string, unknown>,
): Record<string, unknown> {
  return {
    email: (getStringValue(values, 'email') ?? '').trim(),
    password: getStringValue(values, 'password') ?? '',
  };
}

/** Short identity line for the providers listing. */
export function surepetAccountIdentity(config: unknown): string | undefined {
  if (!isRecord(config)) return undefined;
  return getStringValue(config, 'email') || undefined;
}
