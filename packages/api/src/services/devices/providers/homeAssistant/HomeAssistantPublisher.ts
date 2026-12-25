import type { Kysely } from 'kysely';
import type { HomeAssistantRuntimeState, PublishingSelection } from 'shared';
import type { Database } from '../../../../database/index.ts';
import { loadPetStatuses } from '../../../pets/petStatus.ts';
import { householdTimezone } from '../../../settings/appSettings.ts';
import type { DeviceStatusReading } from '../../deviceStatus.ts';
import type { EventBus } from '../../EventBus.ts';
import { PassLoop } from '../../PassLoop.ts';
import type { CameraFrameSource, MqttTransport } from '../../types.ts';
import {
  buildAnnouncement,
  PUBLISHER_OFFLINE,
  PUBLISHER_ONLINE,
  withRemovals,
  type HaObject,
} from './announcement.ts';
import { publisherAvailabilityTopic, type HaTopicSpace } from './topics.ts';

/**
 * Longest edge of a camera picture sent to Home Assistant. Pictures go out
 * again on each tick, not on every change, so a busy litterbox does not
 * resend frames every few seconds.
 */
const FRAME_MAX_EDGE_PX = 640;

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
  cameraFrames: CameraFrameSource | undefined;
  /** Persists what is retained now, so the next run can withdraw it. */
  saveAnnounced: (announced: Announced) => Promise<void>;
  onFailure: (error: unknown) => void;
  now?: () => Date;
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
  private frames: ReadonlyMap<number, Buffer> = new Map();
  /** Set by the loop's tick; the first pass reads frames too. */
  private framesDue = true;
  private readonly loop: PassLoop;

  constructor(options: HomeAssistantPublisherOptions) {
    this.options = options;
    this.announced = options.announced;
    this.loop = new PassLoop({
      eventBus: options.eventBus,
      pass: () => this.pass(),
      onFailure: options.onFailure,
      onTick: () => {
        this.framesDue = true;
      },
    });
  }

  /** Rejects when the first pass fails, so a start that cannot publish is a failed start. */
  async start(): Promise<void> {
    const { transport, space } = this.options;
    await transport.publish(
      publisherAvailabilityTopic(space),
      PUBLISHER_ONLINE,
      RETAINED,
    );
    await this.pass();
    this.loop.start();
  }

  /** Leaves everything announced and says the account is no longer publishing. */
  async stop(): Promise<void> {
    const { transport, space } = this.options;
    await this.loop.stop();
    if (!transport.connected) return;
    await transport
      .publish(publisherAvailabilityTopic(space), PUBLISHER_OFFLINE, RETAINED)
      .catch(() => undefined);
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
      commands: transport.commands,
      pets,
      devices,
      selection,
      frames: await this.loadFrames(devices),
      announced: this.announced,
    });

    const next: Announced = {};
    for (const object of objects) {
      await this.publishObject(object);
      next[object.objectId] = {
        components: object.components,
        configs: object.configs,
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

  /** The pictures read on the last tick, or new ones when one is due. */
  private async loadFrames(
    devices: readonly DeviceStatusReading[],
  ): Promise<ReadonlyMap<number, Buffer>> {
    const source = this.options.cameraFrames;
    if (!source || !this.framesDue) return this.frames;
    this.framesDue = false;
    this.frames = await source.frames(
      devices.map((device) => device.id),
      FRAME_MAX_EDGE_PX,
    );
    return this.frames;
  }
}
