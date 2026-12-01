import { readFile, stat } from 'node:fs/promises';
import type { Kysely } from 'kysely';
import type { HomeAssistantRuntimeState, PublishingSelection } from 'shared';
import type { Database } from '../../../../database/index.ts';
import { loadPetStatuses, type PetStatus } from '../../../pets/petStatus.ts';
import { householdTimezone } from '../../../settings/appSettings.ts';
import type { DeviceStatusReading } from '../../deviceStatus.ts';
import type { EventBus } from '../../EventBus.ts';
import type { MqttTransport } from '../../types.ts';
import {
  buildAnnouncement,
  PUBLISHER_OFFLINE,
  PUBLISHER_ONLINE,
  withRemovals,
  type HaObject,
} from './announcement.ts';
import { publisherAvailabilityTopic, type HaTopicSpace } from './topics.ts';

/** Changes that arrive together (a visit and its weight) go out as one pass. */
const CHANGE_DEBOUNCE_MS = 2_000;
/**
 * Catches what no event announces: a device's signals, a new source, and
 * midnight, when the day's totals start again.
 */
const RECONCILE_INTERVAL_MS = 60_000;

/** Bus topics that mean a pet's or a device's published values may have moved. */
const CHANGE_TOPICS = ['device.event', 'record.changed'] as const;

const RETAINED = { retain: true, qos: 1 } as const;
const CLEARED = '';

type Announced = NonNullable<HomeAssistantRuntimeState['announced']>;

export interface HomeAssistantPublisherOptions {
  db: Kysely<Database>;
  eventBus: EventBus;
  transport: MqttTransport;
  space: HaTopicSpace;
  selection: PublishingSelection | undefined;
  /** What an earlier run left retained on the broker. */
  announced: Announced;
  loadDevices: () => Promise<DeviceStatusReading[]>;
  /** Persists what is retained now, so the next run can withdraw it. */
  saveAnnounced: (announced: Announced) => Promise<void>;
  onFailure: (error: unknown) => void;
  now?: () => Date;
}

interface CachedPhoto {
  filePath: string;
  mtimeMs: number;
  bytes: Buffer;
}

const sameMessage = (a: string | Buffer | undefined, b: string | Buffer) => {
  if (a === undefined) return false;
  if (typeof a === 'string' || typeof b === 'string') return a === b;
  return a.equals(b);
};

/** Empties every retained topic a ledger lists, config topics included. */
export async function withdrawAnnounced(
  transport: Pick<MqttTransport, 'publish'>,
  announced: Announced,
): Promise<void> {
  const topics = Object.values(announced).flatMap((entry) => entry.topics);
  await Promise.all(
    topics.map((topic) => transport.publish(topic, CLEARED, RETAINED)),
  );
}

/**
 * Keeps the broker's retained messages equal to the household as it stands.
 * Every pass rebuilds the whole announcement and sends only what differs from
 * what this run already sent, so an idle minute costs no traffic and a fresh
 * start restores everything a broker without persistence forgot.
 */
export class HomeAssistantPublisher {
  private readonly options: HomeAssistantPublisherOptions;
  private announced: Announced;
  private readonly sent = new Map<string, string | Buffer>();
  private readonly photos = new Map<number, CachedPhoto>();
  private debounce: NodeJS.Timeout | undefined;
  private interval: NodeJS.Timeout | undefined;
  private running: Promise<void> | undefined;
  private again = false;
  private stopped = false;
  private readonly onChange = () => this.schedule();

  constructor(options: HomeAssistantPublisherOptions) {
    this.options = options;
    this.announced = options.announced;
  }

  /** Rejects when the first pass fails, so a start that cannot publish is a failed start. */
  async start(): Promise<void> {
    const { transport, space, eventBus } = this.options;
    await transport.publish(
      publisherAvailabilityTopic(space),
      PUBLISHER_ONLINE,
      RETAINED,
    );
    await this.pass();
    if (this.stopped) return;

    for (const topic of CHANGE_TOPICS) eventBus.subscribe(topic, this.onChange);
    this.interval = setInterval(() => this.request(), RECONCILE_INTERVAL_MS);
    this.interval.unref();
  }

  /** Leaves everything announced and says the account is no longer publishing. */
  async stop(): Promise<void> {
    this.stopped = true;
    const { transport, space, eventBus } = this.options;
    for (const topic of CHANGE_TOPICS) {
      eventBus.unsubscribe(topic, this.onChange);
    }
    clearTimeout(this.debounce);
    clearInterval(this.interval);
    await this.running?.catch(() => undefined);
    if (!transport.connected) return;
    await transport
      .publish(publisherAvailabilityTopic(space), PUBLISHER_OFFLINE, RETAINED)
      .catch(() => undefined);
  }

  private schedule(): void {
    clearTimeout(this.debounce);
    this.debounce = setTimeout(() => this.request(), CHANGE_DEBOUNCE_MS);
    this.debounce.unref();
  }

  /** One pass at a time; a request during a pass runs one more after it. */
  private request(): void {
    if (this.stopped) return;
    if (this.running) {
      this.again = true;
      return;
    }
    this.running = this.pass()
      .catch((error: unknown) => {
        if (!this.stopped) this.options.onFailure(error);
      })
      .finally(() => {
        this.running = undefined;
        if (!this.again) return;
        this.again = false;
        this.request();
      });
  }

  private async pass(): Promise<void> {
    const { db, transport, space, selection } = this.options;
    if (!transport.connected) {
      throw new Error('Its broker is not connected');
    }
    const now = (this.options.now ?? (() => new Date()))();
    const timezone = await householdTimezone(db);
    const [pets, devices] = await Promise.all([
      loadPetStatuses(db, { now, timezone }),
      this.options.loadDevices(),
    ]);

    const objects = buildAnnouncement({
      space,
      availability: transport.availability,
      pets,
      devices,
      selection,
      photos: await this.loadPhotos(pets),
    });

    const next: Announced = {};
    for (const object of objects) {
      await this.publishObject(object);
      next[object.objectId] = {
        components: object.components,
        topics: [object.configTopic, ...object.retained.keys()],
      };
    }
    await this.withdrawGone(next);

    if (JSON.stringify(next) === JSON.stringify(this.announced)) return;
    this.announced = next;
    await this.options.saveAnnounced(next);
  }

  private async publishObject(object: HaObject): Promise<void> {
    const previous = this.announced[object.objectId];
    const removed: Record<string, string> = {};
    for (const [id, platform] of Object.entries(previous?.components ?? {})) {
      if (!(id in object.components)) removed[id] = platform;
    }
    if (Object.keys(removed).length > 0) {
      await this.options.transport.publish(
        object.configTopic,
        JSON.stringify(withRemovals(object.config, removed)),
        RETAINED,
      );
      this.sent.delete(object.configTopic);
    }
    await this.send(object.configTopic, JSON.stringify(object.config));

    for (const [topic, payload] of object.retained) {
      await this.send(topic, payload);
    }
    const kept = new Set([object.configTopic, ...object.retained.keys()]);
    for (const topic of previous?.topics ?? []) {
      if (!kept.has(topic)) await this.clear(topic);
    }
  }

  /** Withdraws the pets and devices that are no longer announced at all. */
  private async withdrawGone(next: Announced): Promise<void> {
    for (const [objectId, entry] of Object.entries(this.announced)) {
      if (objectId in next) continue;
      for (const topic of entry.topics) await this.clear(topic);
    }
  }

  private async send(topic: string, payload: string | Buffer): Promise<void> {
    if (sameMessage(this.sent.get(topic), payload)) return;
    await this.options.transport.publish(topic, payload, RETAINED);
    this.sent.set(topic, payload);
  }

  private async clear(topic: string): Promise<void> {
    await this.options.transport.publish(topic, CLEARED, RETAINED);
    this.sent.delete(topic);
  }

  /** Reads an avatar again only when its file has changed. */
  private async loadPhotos(
    pets: readonly PetStatus[],
  ): Promise<Map<number, Buffer>> {
    const photos = new Map<number, Buffer>();
    await Promise.all(
      pets.map(async (pet) => {
        if (!pet.avatar) {
          this.photos.delete(pet.petId);
          return;
        }
        const { filePath } = pet.avatar;
        const info = await stat(filePath).catch(() => undefined);
        if (!info) return;
        const cached = this.photos.get(pet.petId);
        if (cached?.filePath === filePath && cached.mtimeMs === info.mtimeMs) {
          photos.set(pet.petId, cached.bytes);
          return;
        }
        const bytes = await readFile(filePath);
        this.photos.set(pet.petId, { filePath, mtimeMs: info.mtimeMs, bytes });
        photos.set(pet.petId, bytes);
      }),
    );
    return photos;
  }
}
