import { type Static, Type } from '@fastify/type-provider-typebox';
import { PublishingSelectionSchema } from './publishing.ts';

export const HA_DEFAULT_DISCOVERY_PREFIX = 'homeassistant';

/**
 * A `home_assistant` provider account: where the household is published, and
 * what is held back.
 */
export const HomeAssistantAccountConfigSchema = Type.Object({
  /**
   * How the account reaches Home Assistant. A union of one today, so a direct
   * connection later is another member and not a migration.
   */
  via: Type.Union([
    Type.Object({
      kind: Type.Literal('mqtt'),
      /** A provider account whose provider offers an MQTT transport. */
      account_id: Type.Number(),
    }),
  ]),
  /**
   * Root of Home Assistant's MQTT discovery topics. Defaults to
   * {@link HA_DEFAULT_DISCOVERY_PREFIX}; worth changing only for a Home
   * Assistant that was set up with another one.
   */
  discovery_prefix: Type.Optional(Type.String()),
  publishing: Type.Optional(PublishingSelectionSchema),
});
export type HomeAssistantAccountConfig = Static<
  typeof HomeAssistantAccountConfigSchema
>;

/** Plain topic levels only: a wildcard here would announce to nobody. */
export function isValidHaDiscoveryPrefix(prefix: string): boolean {
  if (prefix === '' || /[#+\s]/.test(prefix) || prefix.includes('\0')) {
    return false;
  }
  return !prefix.startsWith('/') && !prefix.endsWith('/');
}

const AnnouncedObjectSchema = Type.Object({
  /** Component id to its platform, which a later removal has to name. */
  components: Type.Record(Type.String(), Type.String()),
  /**
   * Component id to the settings it was announced with, so an entity whose
   * value is not read yet keeps them rather than leaving Home Assistant.
   */
  configs: Type.Optional(
    Type.Record(Type.String(), Type.Record(Type.String(), Type.Unknown())),
  ),
  /** Every retained topic published for the object, its config included. */
  topics: Type.Array(Type.String()),
});

/**
 * Provider-managed state. Written only by the account manager, never sent to
 * the client.
 */
export const HomeAssistantRuntimeStateSchema = Type.Object({
  /**
   * What is retained on the broker for this account, by discovery object id.
   * Whatever is listed here and no longer wanted is withdrawn, including what
   * stopped being wanted while the app was not running.
   */
  announced: Type.Optional(Type.Record(Type.String(), AnnouncedObjectSchema)),
  /** The broker account the entries above were published through. */
  announced_via: Type.Optional(Type.Number()),
});
export type HomeAssistantRuntimeState = Static<
  typeof HomeAssistantRuntimeStateSchema
>;
