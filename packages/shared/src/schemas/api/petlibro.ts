import { type Static, Type } from '@fastify/type-provider-typebox';
import { literalUnion } from '../runtimeSchema.ts';
import { ProviderPetLinkSchema } from './integrations.ts';

/** PetLibro account regions that have a known API host. */
export const PETLIBRO_REGIONS = ['US'] as const;
export type PetLibroRegion = (typeof PETLIBRO_REGIONS)[number];

/**
 * PetLibro refuses longer passwords at login even though its app accepts them
 * at sign-up, so a longer one can never connect.
 */
export const PETLIBRO_PASSWORD_MAX_LENGTH = 18;

/**
 * User-supplied account settings, stored in `provider_account.config`. Tokens
 * and sync cursors are runtime state the provider keeps server-side.
 */
export const PetLibroAccountConfigSchema = Type.Object({
  email: Type.String({ minLength: 1 }),
  password: Type.String({
    minLength: 1,
    maxLength: PETLIBRO_PASSWORD_MAX_LENGTH,
  }),
  region: literalUnion(PETLIBRO_REGIONS),
  /** IANA zone sent with every request; the cloud reads "today" in it. */
  time_zone: Type.Optional(Type.String({ minLength: 1 })),
  pet_links: Type.Optional(Type.Array(ProviderPetLinkSchema)),
});
export type PetLibroAccountConfig = Static<typeof PetLibroAccountConfigSchema>;
