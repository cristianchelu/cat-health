import type {
  HomeAssistantRuntimeState,
  PetFactGroup,
  PublishingSelection,
} from 'shared';
import type { PetStatus } from '../../../pets/petStatus.ts';
import type { DeviceStatusReading } from '../../deviceStatus.ts';
import type { MqttCommandTopics, MqttTransport } from '../../types.ts';
import { controlEntities } from './controlEntities.ts';
import { cameraEntity, deviceEntities } from './deviceEntities.ts';
import {
  isHaPlatform,
  STATELESS_PLATFORMS,
  type HaEntity,
  type HaPlatform,
  type HaUnreadEntity,
} from './entities.ts';
import { petEntities } from './petEntities.ts';
import {
  configTopic,
  deviceCameraTopic,
  deviceObjectId,
  deviceStateTopic,
  haSlug,
  hubObjectId,
  petObjectId,
  petStateTopic,
  publisherAvailabilityTopic,
  type HaTopicSpace,
} from './topics.ts';

export const PUBLISHER_ONLINE = 'online';
export const PUBLISHER_OFFLINE = 'offline';

const ORIGIN = { name: 'Cat Health' };

const DEVICE_ONLINE = 'online';
const DEVICE_OFFLINE = 'offline';

type Announced = NonNullable<HomeAssistantRuntimeState['announced']>;

export interface HaDeviceConfig {
  components: Record<string, Record<string, unknown>>;
  [option: string]: unknown;
}

/** One Home Assistant device: its discovery config and what is retained for it. */
export interface HaObject {
  objectId: string;
  configTopic: string;
  config: HaDeviceConfig;
  /** Component id to platform, kept so a later removal can name it. */
  components: Record<string, HaPlatform>;
  /** Component id to its settings, kept for when its value goes unread. */
  configs: Record<string, Record<string, unknown>>;
  /** Retained messages beside the config: the state, and a camera's picture. */
  retained: Map<string, string | Buffer>;
}

export interface AnnouncementInput {
  space: HaTopicSpace;
  availability: MqttTransport['availability'];
  /** Where devices take commands, when the broker carries them out. */
  commands: MqttCommandTopics | undefined;
  pets: readonly PetStatus[];
  devices: readonly DeviceStatusReading[];
  selection: PublishingSelection | undefined;
  /** The last camera picture by device id, for the devices that have one. */
  frames: ReadonlyMap<number, Buffer>;
  /** What is already announced, whose settings an unread entity keeps. */
  announced: Announced;
}

interface AvailabilityEntry {
  topic: string;
  payload_available: string;
  payload_not_available: string;
  value_template?: string;
}

interface ObjectParts {
  space: HaTopicSpace;
  objectId: string;
  device: Record<string, unknown>;
  /** Start of every entity id Home Assistant derives for the device. */
  slug: string;
  stateTopic: string;
  entities: readonly HaEntity[];
  /** What every entity depends on. */
  availability: AvailabilityEntry[];
  /** Added for the entities that go away with the device itself. */
  deviceAvailability?: AvailabilityEntry;
  state: Record<string, unknown>;
}

const attributesKey = (key: string) => `${key}_attributes`;

function describeObject(parts: ObjectParts): HaObject {
  const { objectId, stateTopic, entities, availability, deviceAvailability } =
    parts;
  const components: Record<string, Record<string, unknown>> = {};
  const platforms: Record<string, HaPlatform> = {};
  const configs: Record<string, Record<string, unknown>> = {};
  const state: Record<string, unknown> = { ...parts.state };

  for (const entity of entities) {
    platforms[entity.key] = entity.platform;
    configs[entity.key] = entity.config;
    components[entity.key] = {
      platform: entity.platform,
      name: entity.name,
      unique_id: `${objectId}_${entity.key}`,
      default_entity_id: `${entity.platform}.${parts.slug}_${haSlug(entity.name)}`,
      ...(STATELESS_PLATFORMS.has(entity.platform)
        ? {}
        : { value_template: `{{ value_json.${entity.key} }}` }),
      ...(entity.attributes
        ? {
            json_attributes_topic: stateTopic,
            json_attributes_template: `{{ value_json.${attributesKey(entity.key)} | tojson }}`,
          }
        : {}),
      ...(entity.alwaysAvailable && deviceAvailability
        ? { availability, availability_mode: 'all' }
        : {}),
      ...entity.config,
    };
    if (entity.value !== undefined) state[entity.key] = entity.value;
    if (entity.attributes) state[attributesKey(entity.key)] = entity.attributes;
  }

  return {
    objectId,
    configTopic: configTopic(parts.space, objectId),
    config: {
      device: { identifiers: [objectId], ...parts.device },
      origin: ORIGIN,
      components,
      state_topic: stateTopic,
      availability: deviceAvailability
        ? [...availability, deviceAvailability]
        : availability,
      availability_mode: 'all',
      qos: 1,
    },
    components: platforms,
    configs,
    retained: new Map([[stateTopic, JSON.stringify(state)]]),
  };
}

/**
 * The hub every pet and device hangs off. Its one entity reads the broker
 * connection's own availability and has none itself, so it says Disconnected
 * where everything else can only say Unavailable.
 */
function hubObject(input: AnnouncementInput): HaObject {
  const objectId = hubObjectId(input.space);
  return {
    objectId,
    configTopic: configTopic(input.space, objectId),
    config: {
      device: {
        identifiers: [objectId],
        name: 'Cat Health',
        manufacturer: 'Cat Health',
      },
      origin: ORIGIN,
      components: {
        connection: {
          platform: 'binary_sensor',
          name: 'Connection',
          unique_id: `${objectId}_connection`,
          default_entity_id: 'binary_sensor.cat_health_connection',
          device_class: 'connectivity',
          entity_category: 'diagnostic',
          state_topic: input.availability.topic,
          payload_on: input.availability.online,
          payload_off: input.availability.offline,
        },
      },
    },
    components: { connection: 'binary_sensor' },
    configs: {},
    retained: new Map(),
  };
}

/** Resolves each unread entity as `HaUnreadEntity` says, from the ledger. */
function withRememberedSettings(
  entities: readonly (HaEntity | HaUnreadEntity)[],
  announced: Announced[string] | undefined,
): HaEntity[] {
  return entities.flatMap((entity): HaEntity[] => {
    if (!('unread' in entity)) return [entity];
    const platform = announced?.components[entity.key];
    const config = announced?.configs?.[entity.key];
    if (!platform || !isHaPlatform(platform) || !config) return [];
    return [
      {
        key: entity.key,
        name: entity.name,
        platform,
        config,
        value: null,
        attributes: entity.attributes,
        alwaysAvailable: entity.alwaysAvailable,
      },
    ];
  });
}

function heldBackByPet(
  selection: PublishingSelection | undefined,
): Map<number, Set<PetFactGroup>> {
  const byPet = new Map<number, Set<PetFactGroup>>();
  for (const entry of selection?.excluded_pet_groups ?? []) {
    byPet.set(entry.pet_id, new Set(entry.groups));
  }
  return byPet;
}

const NOTHING_HELD_BACK: ReadonlySet<PetFactGroup> = new Set();

/**
 * Everything that should be retained on the broker for the household as it
 * stands: the hub, a device per pet, a device per reachable device the
 * account does not hold back. Pure, so what Home Assistant is told can be
 * read off a status without a broker.
 */
export function buildAnnouncement(input: AnnouncementInput): HaObject[] {
  const { space } = input;
  const hubId = hubObjectId(space);
  const availability: AvailabilityEntry[] = [
    {
      topic: input.availability.topic,
      payload_available: input.availability.online,
      payload_not_available: input.availability.offline,
    },
    {
      topic: publisherAvailabilityTopic(space),
      payload_available: PUBLISHER_ONLINE,
      payload_not_available: PUBLISHER_OFFLINE,
    },
  ];
  const heldBack = heldBackByPet(input.selection);
  const excludedDevices = new Set(input.selection?.excluded_device_ids ?? []);
  const objects = [hubObject(input)];

  for (const pet of input.pets) {
    const entities = petEntities(
      pet,
      heldBack.get(pet.petId) ?? NOTHING_HELD_BACK,
    );
    // A pet with nothing to say is not announced as an empty device.
    if (entities.length === 0) continue;

    objects.push(
      describeObject({
        space,
        objectId: petObjectId(space, pet.petId),
        device: {
          name: pet.name,
          model: pet.breed === '' ? 'Cat' : pet.breed,
          via_device: hubId,
        },
        slug: haSlug(pet.name),
        stateTopic: petStateTopic(space, pet.petId),
        entities,
        availability,
        state: { day_start: pet.dayStart.toISOString() },
      }),
    );
  }

  for (const device of input.devices) {
    if (excludedDevices.has(device.id)) continue;
    const stateTopic = deviceStateTopic(space, device.id);
    const cameraTopic = deviceCameraTopic(space, device.id);
    const frame = input.frames.get(device.id);
    const objectId = deviceObjectId(space, device.id);
    const entities = withRememberedSettings(
      deviceEntities(device),
      input.announced[objectId],
    );
    if (input.commands && device.controls) {
      entities.push(
        ...controlEntities(device.id, device.controls, input.commands),
      );
    }
    if (frame) entities.push(cameraEntity(cameraTopic));
    const object = describeObject({
      space,
      objectId,
      device: { name: device.name, model: device.type, via_device: hubId },
      slug: haSlug(device.name),
      stateTopic,
      entities,
      availability,
      deviceAvailability: {
        topic: stateTopic,
        value_template: '{{ value_json.availability }}',
        payload_available: DEVICE_ONLINE,
        payload_not_available: DEVICE_OFFLINE,
      },
      state: {
        availability:
          device.status === 'online' ? DEVICE_ONLINE : DEVICE_OFFLINE,
      },
    });
    if (frame) object.retained.set(cameraTopic, frame);
    objects.push(object);
  }

  return objects;
}

/**
 * The config that takes `removed` components away from a device Home
 * Assistant already knows. A component it has seen stays until it is told the
 * component's platform and nothing else; leaving it out is not enough.
 */
export function withRemovals(
  config: HaDeviceConfig,
  removed: Record<string, string>,
): HaDeviceConfig {
  const components = { ...config.components };
  for (const [id, platform] of Object.entries(removed)) {
    components[id] = { platform };
  }
  return { ...config, components };
}
