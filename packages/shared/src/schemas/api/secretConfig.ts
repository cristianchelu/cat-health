import { Type } from '@fastify/type-provider-typebox';

import { literalUnion } from '../runtimeSchema.ts';

/**
 * Config keys that hold a credential, in any provider's account or device
 * config. The API never returns their values: a response lists which of them
 * are stored instead. An update that leaves one out or blank keeps the stored
 * value, and one that sends `null` removes it.
 */
export const SECRET_CONFIG_KEYS = [
  'password',
  'client_key',
  'api_key',
  'token',
  'encryptionKey',
  'snapshotAuth',
] as const;
export type SecretConfigKey = (typeof SECRET_CONFIG_KEYS)[number];

export const SecretConfigKeySchema = literalUnion(SECRET_CONFIG_KEYS);

export function isSecretConfigKey(key: string): key is SecretConfigKey {
  return SECRET_CONFIG_KEYS.some((secret) => secret === key);
}

/**
 * Which of a config's secret keys hold a value on the server, by name and
 * never by value. A form shows a stored one as kept when left blank, and offers
 * to remove it where the provider's schema lets the config leave it out.
 */
export const StoredSecretsSchema = Type.Array(SecretConfigKeySchema);
