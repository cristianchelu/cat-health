import type { PetKitAccountConfig, PetKitSyncConfig } from 'shared';
import type {
  PetKitCloudDevice,
  PetKitClient,
  PetKitFeederMediaRecords,
} from '../../../../lib/petkit/index.ts';
import type {
  FeederDispenseRecord,
  FeederEatRecord,
} from '../../../../lib/petkit/types/feeder.ts';
import type {
  LitterVisitRecord,
  PetOutGraphEntry,
} from '../../../../lib/petkit/types/litter.ts';
import type { EventData } from '../../../../domain/events.ts';
import type { Device, ProviderDeps } from '../../types.ts';
import type { ActivityBridge, ActivitySession } from './ActivityBridge.ts';
import type { ResolvedPet } from './ingest/resolvePetId.ts';
import type { LitterController } from './LitterController.ts';
import type { FeederController } from './FeederController.ts';
import {
  indexFeederSnapshotMedia,
  indexLitterSnapshotMedia,
  parsePetKitUserId,
} from './snapshotCandidate.ts';
import {
  mapDispenseRecordToEvent,
  mapFeedRecordToEvent,
} from './ingest/mapFeedRecord.ts';
import {
  mapLitterVisitRecordToEvent,
  mapPetOutGraphEntryToEvent,
} from './ingest/mapLitterRecord.ts';
import {
  ingestPetKitRecord,
  type PetKitRecordEvent,
} from './ingest/ingestDatapoint.ts';
import {
  advanceCursorSeconds,
  isWithinCursorWindow,
  retreatCursorSeconds,
} from './ingest/syncCursor.ts';
import {
  findOpenFeedRecord,
  findOpenLitterGraphEntry,
  isCompletedFeedRecord,
  isCompletedLitterRecord,
  isOpenFeedRecord,
  isOpenLitterRecord,
  resolveSessionPet,
} from './ingest/sessionIdentity.ts';

/** The newest completion one batch of records saw, and its oldest failed one. */
interface BatchProgress {
  newest: number | null;
  oldestFailed: number | null;
}

/** When a litter visit ended, or null while it is still open. */
function litterCompletion(
  record: LitterVisitRecord | PetOutGraphEntry,
): number | null {
  if (!isCompletedLitterRecord(record)) return null;
  return record.content?.timeOut ?? null;
}

/** When a meal ended, or null while it is still open. */
function mealCompletion(record: FeederEatRecord): number | null {
  if (!isCompletedFeedRecord(record)) return null;
  return record.eatEndTime;
}

/**
 * When a dispense served food, or null when it did not: a meal skipped or
 * still pending carries its planned time, which can be later today.
 */
function servingCompletion(record: FeederDispenseRecord): number | null {
  if (record.outcome !== 'dispensed') return null;
  return record.dispensedAt;
}

/**
 * The pet of the device's open session, for that session's own record only,
 * not for every other record that happens to be inside the lookback window.
 */
function openSessionPet<R>(
  session: ActivitySession | undefined,
  record: R,
  isOpen: (record: R, session: ActivitySession) => boolean,
): ResolvedPet | null {
  if (!session || !isOpen(record, session)) return null;
  return session.resolvedPet ?? null;
}

export interface PetKitIngestCoordinatorOptions {
  deps: ProviderDeps;
  activityBridge: ActivityBridge;
  getAccountConfig: () => PetKitAccountConfig;
  getSync: () => PetKitSyncConfig | undefined;
  persistCursor: (
    kind: 'litter' | 'feed',
    externalId: string,
    next: number,
  ) => Promise<void>;
}

/**
 * Turns raw PetKit cloud records into cat-health events for one account:
 * onboard-pet identity polling, camera snapshot-candidate indexing, record →
 * event ingest, and per-device sync-cursor advance. The account manager keeps
 * only refresh and lifecycle.
 */
export class PetKitIngestCoordinator {
  private readonly deps: ProviderDeps;
  private readonly activityBridge: ActivityBridge;
  private readonly getAccountConfig: () => PetKitAccountConfig;
  private readonly getSync: () => PetKitSyncConfig | undefined;
  private readonly persistCursor: PetKitIngestCoordinatorOptions['persistCursor'];

  constructor(options: PetKitIngestCoordinatorOptions) {
    this.deps = options.deps;
    this.activityBridge = options.activityBridge;
    this.getAccountConfig = options.getAccountConfig;
    this.getSync = options.getSync;
    this.persistCursor = options.persistCursor;
  }

  updateLitterSnapshotCandidate(
    controller: LitterController,
    cloudDevice: PetKitCloudDevice,
    client: PetKitClient,
    visitRecords: LitterVisitRecord[],
    graph: PetOutGraphEntry[],
  ): void {
    if (!controller.getState()?.hasCamera) {
      controller.setSnapshotCandidate(null);
      return;
    }

    const session = client.getSession();
    const candidate = indexLitterSnapshotMedia({
      deviceId: cloudDevice.deviceId,
      userId: parsePetKitUserId(session?.userId),
      deviceType: cloudDevice.deviceType,
      visitRecords,
      graphEntries: graph,
      subscriptionActive: false,
    });
    controller.setSnapshotCandidate(candidate, client.getBaseUrl());
  }

  updateFeederSnapshotCandidate(
    controller: FeederController,
    cloudDevice: PetKitCloudDevice,
    client: PetKitClient,
    mediaRecords: PetKitFeederMediaRecords,
  ): void {
    if (!controller.getState()?.hasCamera) {
      controller.setSnapshotCandidate(null);
      return;
    }

    const session = client.getSession();
    const candidate = indexFeederSnapshotMedia({
      deviceId: cloudDevice.deviceId,
      userId: parsePetKitUserId(session?.userId),
      deviceType: cloudDevice.deviceType,
      records: mediaRecords,
      subscriptionActive: false,
    });
    controller.setSnapshotCandidate(candidate, client.getBaseUrl());
  }

  async pollLitterSessionIdentity(
    deviceId: number,
    graph: PetOutGraphEntry[],
    localPetWeights: ReadonlyMap<number, number>,
  ): Promise<void> {
    const session = this.activityBridge.getSession(deviceId);
    if (!session || session.kind !== 'litter') return;

    const openEntry = findOpenLitterGraphEntry(graph, session);
    const resolvedPet = resolveSessionPet({
      config: this.getAccountConfig(),
      session,
      graphEntry: openEntry,
      localPetWeights,
    });
    if (resolvedPet) this.activityBridge.setResolvedPet(deviceId, resolvedPet);
  }

  async pollFeederSessionIdentity(
    deviceId: number,
    records: FeederEatRecord[],
    localPetWeights: ReadonlyMap<number, number>,
  ): Promise<void> {
    const session = this.activityBridge.getSession(deviceId);
    if (!session || session.kind !== 'feeder') return;

    const openRecord = findOpenFeedRecord(records, session);
    const resolvedPet = resolveSessionPet({
      config: this.getAccountConfig(),
      session,
      feedRecord: openRecord,
      localPetWeights,
    });
    if (resolvedPet) this.activityBridge.setResolvedPet(deviceId, resolvedPet);
  }

  async ingestLitterRecords(
    device: Device,
    graph: PetOutGraphEntry[],
    visitRecords: LitterVisitRecord[],
    localPetWeights: ReadonlyMap<number, number>,
  ): Promise<void> {
    const config = this.getAccountConfig();
    const session = this.activityBridge.getSession(device.id);
    const litterSession = session?.kind === 'litter' ? session : undefined;
    const cursor = this.getSync()?.litter_cursors?.[device.external_id] ?? null;
    const sessionPetOf = (record: LitterVisitRecord | PetOutGraphEntry) =>
      openSessionPet(litterSession, record, isOpenLitterRecord);

    // The device's own records go first, so a visit the graph lists too is
    // stored from the record, and the graph's copy can only name its pet.
    const visits = await this.ingestBatch(device, cursor, {
      what: 'litter visit',
      records: visitRecords,
      completion: litterCompletion,
      toEvent: (record) =>
        mapLitterVisitRecordToEvent({
          record,
          localDeviceId: device.id,
          accountConfig: config,
          sessionPet: sessionPetOf(record),
          localPetWeights,
        }),
    });
    const graphVisits = await this.ingestBatch(device, cursor, {
      what: 'litter graph',
      records: graph,
      completion: litterCompletion,
      toEvent: (record) =>
        mapPetOutGraphEntryToEvent({
          record,
          localDeviceId: device.id,
          accountConfig: config,
          sessionPet: sessionPetOf(record),
          localPetWeights,
        }),
    });

    await this.advanceCursor('litter', device.external_id, cursor, [
      visits,
      graphVisits,
    ]);
  }

  async ingestFeedRecords(
    device: Device,
    records: FeederEatRecord[],
    dispenseRecords: FeederDispenseRecord[],
    localPetWeights: ReadonlyMap<number, number>,
  ): Promise<void> {
    const config = this.getAccountConfig();
    const session = this.activityBridge.getSession(device.id);
    const feederSession = session?.kind === 'feeder' ? session : undefined;
    const cursor = this.getSync()?.feed_cursors?.[device.external_id] ?? null;

    const meals = await this.ingestBatch(device, cursor, {
      what: 'feed',
      records,
      completion: mealCompletion,
      toEvent: (record) =>
        mapFeedRecordToEvent({
          record,
          localDeviceId: device.id,
          accountConfig: config,
          sessionPet: openSessionPet(feederSession, record, isOpenFeedRecord),
          localPetWeights,
        }),
    });
    // Dispenses come from the same records payload, so they share the feed cursor.
    const servings = await this.ingestBatch(device, cursor, {
      what: 'dispense',
      records: dispenseRecords,
      completion: servingCompletion,
      toEvent: (record) =>
        mapDispenseRecordToEvent({ record, localDeviceId: device.id }),
    });

    await this.advanceCursor('feed', device.external_id, cursor, [
      meals,
      servings,
    ]);
  }

  /**
   * Stores each completed record inside the cursor's window, and reports the
   * newest completion it saw and the oldest whose ingest failed.
   */
  private async ingestBatch<R, D extends EventData>(
    device: Device,
    cursor: number | null,
    batch: {
      what: string;
      records: readonly R[];
      completion: (record: R) => number | null;
      toEvent: (record: R) => PetKitRecordEvent<D> | null;
    },
  ): Promise<BatchProgress> {
    const progress: BatchProgress = { newest: null, oldestFailed: null };

    for (const record of batch.records) {
      const completion = batch.completion(record);
      if (!isWithinCursorWindow(completion, cursor)) continue;
      progress.newest = advanceCursorSeconds(progress.newest, completion);

      const event = batch.toEvent(record);
      if (!event) continue;

      await ingestPetKitRecord(this.deps, event).catch((error) => {
        progress.oldestFailed = retreatCursorSeconds(
          progress.oldestFailed,
          completion,
        );
        this.deps.logger.error(
          `PetKit ${batch.what} ingest failed for device ${device.name}:`,
          error,
        );
      });
    }

    return progress;
  }

  /**
   * Persists a per-device cursor only when it advanced. A failed ingest clamps
   * it to that record's completion time, so the next refresh window still
   * covers the record; one already stored is not stored again.
   */
  private async advanceCursor(
    kind: 'litter' | 'feed',
    externalId: string,
    previous: number | null,
    batches: BatchProgress[],
  ): Promise<void> {
    let newest = previous;
    let oldestFailed: number | null = null;
    for (const batch of batches) {
      newest = advanceCursorSeconds(newest, batch.newest);
      oldestFailed = retreatCursorSeconds(oldestFailed, batch.oldestFailed);
    }

    const next = retreatCursorSeconds(newest, oldestFailed);
    if (next == null || (previous != null && next <= previous)) return;
    await this.persistCursor(kind, externalId, next);
  }
}
