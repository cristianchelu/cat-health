import {
  HA_DEFAULT_DISCOVERY_PREFIX,
  HomeAssistantAccountConfigSchema,
  HomeAssistantRuntimeStateSchema,
  isValidHaDiscoveryPrefix,
  parseWithSchema,
  type HomeAssistantAccountConfig,
  type HomeAssistantRuntimeState,
} from 'shared';

/** The account's config, or `undefined` when it cannot be published with. */
export function parseHomeAssistantConfig(
  config: unknown,
): HomeAssistantAccountConfig | undefined {
  const parsed = parseWithSchema(HomeAssistantAccountConfigSchema, config);
  if (!parsed) return undefined;
  const prefix = parsed.discovery_prefix;
  if (
    prefix !== undefined &&
    prefix !== '' &&
    !isValidHaDiscoveryPrefix(prefix)
  ) {
    return undefined;
  }
  return parsed;
}

export function discoveryPrefixOf(config: HomeAssistantAccountConfig): string {
  const prefix = config.discovery_prefix?.trim();
  return prefix ? prefix : HA_DEFAULT_DISCOVERY_PREFIX;
}

/** A ledger that does not parse is treated as nothing announced. */
export function parseHomeAssistantRuntime(
  state: unknown,
): HomeAssistantRuntimeState {
  return { ...(parseWithSchema(HomeAssistantRuntimeStateSchema, state) ?? {}) };
}
