import { PETLIBRO_REGIONS, type PetLibroRegion } from 'shared';
import { getStringValue, isRecord } from '@/lib/utils';

/**
 * Pure helpers for the PetLibro account config. Only user-supplied values live
 * here; the token and sync cursors stay server-side.
 */

export type PetLibroConfigFormValues = {
  email: string;
  password: string;
  region: PetLibroRegion;
};

const DEFAULT_REGION: PetLibroRegion = PETLIBRO_REGIONS[0];

export const petlibroDefaultConfigValues: PetLibroConfigFormValues = {
  email: '',
  password: '',
  region: DEFAULT_REGION,
};

function toRegion(value: string | undefined): PetLibroRegion {
  return PETLIBRO_REGIONS.find((region) => region === value) ?? DEFAULT_REGION;
}

/** Never throws, so an account with a partial config still opens in the form. */
export function petlibroToFormValues(
  config: unknown,
): PetLibroConfigFormValues {
  if (!isRecord(config)) return { ...petlibroDefaultConfigValues };
  return {
    email: getStringValue(config, 'email') ?? '',
    password: getStringValue(config, 'password') ?? '',
    region: toRegion(getStringValue(config, 'region')),
  };
}

export function petlibroToConfig(
  values: Record<string, unknown>,
): Record<string, unknown> {
  return {
    email: (getStringValue(values, 'email') ?? '').trim(),
    password: getStringValue(values, 'password') ?? '',
    region: toRegion(getStringValue(values, 'region')),
  };
}

/** Short identity line for the providers listing. */
export function petlibroAccountIdentity(config: unknown): string | undefined {
  if (!isRecord(config)) return undefined;
  return getStringValue(config, 'email') || undefined;
}
