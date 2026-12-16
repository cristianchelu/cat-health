import {
  isRecord,
  parseWithSchema,
  PetKitAccountConfigSchema,
  PetKitSyncConfigSchema,
  type PetKitAccountConfig,
  type PetKitRuntimeState,
} from 'shared';

export function parseAccountConfig(config: unknown): PetKitAccountConfig {
  const parsed = parseWithSchema(PetKitAccountConfigSchema, config);
  if (!parsed) {
    throw new Error('PetKit account config must include username and password');
  }
  return {
    username: parsed.username,
    password: parsed.password,
    ...(parsed.pet_links !== undefined ? { pet_links: parsed.pet_links } : {}),
  };
}

/**
 * Provider-owned runtime state. Always optional — a freshly connected account
 * has none, and a missing or malformed blob just means the next login
 * re-derives everything.
 *
 * Parsing is per field on purpose. `parseWithSchema` is Check-only, so a
 * single bad value would otherwise discard the whole blob — including the
 * ingest cursors.
 */
export function parseRuntimeState(runtimeState: unknown): PetKitRuntimeState {
  if (!isRecord(runtimeState)) return {};

  const parsed: PetKitRuntimeState = {};
  const {
    region,
    timezone,
    api_base_url,
    session_id,
    session_user_id,
    session_expires_in,
    session_created_at,
    sync,
  } = runtimeState;

  if (typeof region === 'string' && region.length > 0) {
    parsed.region = region;
  }
  if (typeof timezone === 'string' && timezone.length > 0) {
    parsed.timezone = timezone;
  }
  if (typeof api_base_url === 'string' && api_base_url.length > 0) {
    parsed.api_base_url = api_base_url;
  }
  if (typeof session_id === 'string' && session_id.length > 0) {
    parsed.session_id = session_id;
  }
  if (typeof session_user_id === 'string' && session_user_id.length > 0) {
    parsed.session_user_id = session_user_id;
  }
  if (
    typeof session_expires_in === 'number' &&
    Number.isFinite(session_expires_in)
  ) {
    parsed.session_expires_in = session_expires_in;
  }
  if (typeof session_created_at === 'string' && session_created_at.length > 0) {
    parsed.session_created_at = session_created_at;
  }
  const parsedSync = parseWithSchema(PetKitSyncConfigSchema, sync);
  if (parsedSync) {
    parsed.sync = parsedSync;
  }

  return parsed;
}
