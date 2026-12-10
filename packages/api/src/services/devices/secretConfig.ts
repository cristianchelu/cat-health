import {
  isRecord,
  isSecretConfigKey,
  SECRET_CONFIG_KEYS,
  type SecretConfigKey,
} from 'shared';

/** An account's or device's config as a client may see it. */
export interface RedactedConfig {
  config: unknown;
  storedSecrets: SecretConfigKey[];
}

function isStored(value: unknown): boolean {
  return value !== undefined && value !== null && value !== '';
}

/** `config` without the values of its `SECRET_CONFIG_KEYS`, and which of them are set. */
export function redactConfig(config: unknown): RedactedConfig {
  if (!isRecord(config)) return { config, storedSecrets: [] };
  const visible: Record<string, unknown> = {};
  const storedSecrets: SecretConfigKey[] = [];
  for (const [key, value] of Object.entries(config)) {
    if (isSecretConfigKey(key)) {
      if (isStored(value)) storedSecrets.push(key);
      continue;
    }
    visible[key] = value;
  }
  return { config: visible, storedSecrets };
}

/** `config` without the secrets it sends as `null`, which a write takes to mean "no value". */
export function withoutRemovedSecrets(
  config: Record<string, unknown>,
): Record<string, unknown> {
  const kept = { ...config };
  for (const key of SECRET_CONFIG_KEYS) {
    if (config[key] === null) delete kept[key];
  }
  return kept;
}

/**
 * `next` with what `redactConfig` hid put back from `previous`: a secret left
 * out or blank keeps its stored value, and one sent as `null` is removed.
 */
export function keepStoredSecrets(
  next: Record<string, unknown>,
  previous: unknown,
): Record<string, unknown> {
  const merged = withoutRemovedSecrets(next);
  if (!isRecord(previous)) return merged;
  for (const key of SECRET_CONFIG_KEYS) {
    if (next[key] !== null && !isStored(next[key]) && isStored(previous[key])) {
      merged[key] = previous[key];
    }
  }
  return merged;
}

/** Credentials written into a URL, decoded, and the URL without them. */
export interface UrlCredentials {
  url: string;
  username: string;
  password: string;
}

/**
 * `part` of a URL with each run of `%XX` escapes decoded and a `%` that starts
 * no escape kept as written: a password typed as `50%off` is what the user meant.
 */
function decodeUrlPart(part: string): string {
  return part.replace(/(?:%[0-9A-Fa-f]{2})+/g, (run) => {
    try {
      return decodeURIComponent(run);
    } catch {
      return run;
    }
  });
}

/** The credentials `raw` carries, or null when it names none or is not a URL. */
export function splitUrlCredentials(raw: string): UrlCredentials | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (!url.username && !url.password) return null;
  const username = decodeUrlPart(url.username);
  const password = decodeUrlPart(url.password);
  url.username = '';
  url.password = '';
  return { url: url.toString(), username, password };
}

/** A URL a provider cannot use with credentials in it. Carries a 400 so a route lets it propagate. */
export class UrlCredentialsRefused extends Error {
  readonly statusCode = 400;
  constructor(field: string) {
    super(`${field} must not include a username or password`);
    this.name = 'UrlCredentialsRefused';
  }
}

/** Throws `UrlCredentialsRefused` when `value` is a URL with credentials written into it. */
export function refuseUrlCredentials(value: unknown, field: string): void {
  if (typeof value === 'string' && splitUrlCredentials(value)) {
    throw new UrlCredentialsRefused(field);
  }
}
