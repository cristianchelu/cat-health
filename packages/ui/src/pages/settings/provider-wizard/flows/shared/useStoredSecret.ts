import {
  useController,
  type Control,
  type FieldPath,
  type FieldValues,
} from 'react-hook-form';
import { isOptionalKey, type SecretConfigKey } from 'shared';

interface StoredSecretOptions<TFieldValues extends FieldValues> {
  control: Control<TFieldValues>;
  /** The form field holding `secret`, e.g. `config.password`. */
  name: FieldPath<TFieldValues>;
  secret: SecretConfigKey;
  /** The provider's config schema, which decides whether `secret` may be left out. */
  schema: Parameters<typeof isOptionalKey>[0];
  storedSecrets: readonly SecretConfigKey[];
}

export interface StoredSecret {
  /** A value is stored and the form has not marked it for removal, so a blank field keeps it. */
  kept: boolean;
  /** `kept`, and the provider's schema lets the config do without it. */
  removable: boolean;
  /** Marks the stored value for removal; the API removes a secret sent as `null`. */
  remove: () => void;
}

/** What a secret field in an edit form may do with the value the server holds for it. */
export function useStoredSecret<TFieldValues extends FieldValues>({
  control,
  name,
  secret,
  schema,
  storedSecrets,
}: StoredSecretOptions<TFieldValues>): StoredSecret {
  const { field } = useController({ control, name });
  const kept = storedSecrets.includes(secret) && field.value !== null;
  return {
    kept,
    removable: kept && isOptionalKey(schema, secret),
    remove: () => field.onChange(null),
  };
}
