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
import type { Device, ProviderDeps } from '../../types.ts';
import type { ActivityBridge } from './ActivityBridge.ts';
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
import { ingestPetKitRecord } from './ingest/ingestDatapoint.ts';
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
  resolveSessionPetId,
} from './ingest/sessionIdentity.ts';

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
    const resolvedPetId = resolveSessionPetId({
      config: this.getAccountConfig(),
      session,
      graphEntry: openEntry,
      localPetWeights,
    });
    if (resolvedPetId != null) {
      this.activityBridge.setResolvedPetId(deviceId, resolvedPetId);
    }
  }

  async pollFeederSessionIdentity(
    deviceId: number,
    records: FeederEatRecord[],
    localPetWeights: ReadonlyMap<number, number>,
  ): Promise<void> {
    const session = this.activityBridge.getSession(deviceId);
    if (!session || session.kind !== 'feeder') return;

    const openRecord = findOpenFeedRecord(records, session);
    const resolvedPetId = resolveSessionPetId({
      config: this.getAccountConfig(),
      session,
      feedRecord: openRecord,
      localPetWeights,
    });
    if (resolvedPetId != null) {
      this.activityBridge.setResolvedPetId(deviceId, resolvedPetId);
    }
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
    let maxCursor = cursor;
    let failedFloor: number | null = null;

    // The device's own records go first, so a visit the graph lists too is
    // stored from the record, and the graph's copy can only name its pet.
    for (const record of visitRecords) {
      if (!isCompletedLitterRecord(record)) continue;
      const completion = record.content?.timeOut ?? null;
      if (!isWithinCursorWindow(completion, cursor)) continue;
      maxCursor = advanceCursorSeconds(maxCursor, completion);

      const event = mapLitterVisitRecordToEvent({
        record,
        localDeviceId: device.id,
        accountConfig: config,
        // The open-session pet identifies only the session's own record, not
        // every other record that happens to be inside the lookback window.
        sessionPetId:
          litterSession && isOpenLitterRecord(record, litterSession)
            ? (litterSession.resolvedPetId ?? null)
            : null,
        localPetWeights,
      });
      if (!event) continue;

      await ingestPetKitRecord(this.deps, event).catch((error) => {
        failedFloor = retreatCursorSeconds(failedFloor, completion);
        this.deps.logger.error(
          `PetKit litter visit ingest failed for device ${device.name}:`,
          error,
        );
      });
    }

    for (const entry of graph) {
      if (!isCompletedLitterRecord(entry)) continue;
      const completion = entry.content?.timeOut ?? null;
      if (!isWithinCursorWindow(completion, cursor)) continue;
      maxCursor = advanceCursorSeconds(maxCursor, completion);

      const event = mapPetOutGraphEntryToEvent({
        record: entry,
        localDeviceId: device.id,
        accountConfig: config,
        sessionPetId:
          litterSession && isOpenLitterRecord(entry, litterSession)
            ? (litterSession.resolvedPetId ?? null)
            : null,
        localPetWeights,
      });
      if (!event) continue;

      await ingestPetKitRecord(this.deps, event).catch((error) => {
        failedFloor = retreatCursorSeconds(failedFloor, completion);
        this.deps.logger.error(
          `PetKit litter ingest failed for device ${device.name}:`,
          error,
        );
      });
    }

    // A failed ingest clamps the cursor to that record's completion time so
    // the next refresh window still covers it (a record already stored is not stored again).
    await this.advanceCursor(
      'litter',
      device.external_id,
      cursor,
      retreatCursorSeconds(maxCursor, failedFloor),
    );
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
    let maxCursor = cursor;
    let failedFloor: number | null = null;

    for (const record of records) {
      if (!isCompletedFeedRecord(record)) continue;
      const completion = record.eatEndTime ?? null;
      if (!isWithinCursorWindow(completion, cursor)) continue;
      maxCursor = advanceCursorSeconds(maxCursor, completion);

      const event = mapFeedRecordToEvent({
        record,
        localDeviceId: device.id,
        accountConfig: config,
        // The open-session pet identifies only the session's own record, not
        // every other record that happens to be inside the lookback window.
        sessionPetId:
          feederSession && isOpenFeedRecord(record, feederSession)
            ? (feederSession.resolvedPetId ?? null)
            : null,
        localPetWeights,
      });
      if (!event) continue;

      await ingestPetKitRecord(this.deps, event).catch((error) => {
        failedFloor = retreatCursorSeconds(failedFloor, completion);
        this.deps.logger.error(
          `PetKit feed ingest failed for device ${device.name}:`,
          error,
        );
      });
    }

    // Dispense events share the feed cursor: they come from the same records
    // payload and complete at `dispensedAt`. Only a
    // serving moves the cursor, because a meal skipped or still pending carries
    // its planned time, which can be later today.
    for (const record of dispenseRecords) {
      const event = mapDispenseRecordToEvent({
        record,
        localDeviceId: device.id,
      });
      if (!event) continue;

      const completion = record.dispensedAt;
      if (!isWithinCursorWindow(completion, cursor)) continue;
      maxCursor = advanceCursorSeconds(maxCursor, completion);

      await ingestPetKitRecord(this.deps, event).catch((error) => {
        failedFloor = retreatCursorSeconds(failedFloor, completion);
        this.deps.logger.error(
          `PetKit dispense ingest failed for device ${device.name}:`,
          error,
        );
      });
    }

    // A failed ingest clamps the cursor to that record's completion time so
    // the next refresh window still covers it (a record already stored is not stored again).
    await this.advanceCursor(
      'feed',
      device.external_id,
      cursor,
      retreatCursorSeconds(maxCursor, failedFloor),
    );
  }

  /** Persist a per-device cursor only when it actually advanced. */
  private async advanceCursor(
    kind: 'litter' | 'feed',
    externalId: string,
    previous: number | null,
    next: number | null,
  ): Promise<void> {
    if (next == null || (previous != null && next <= previous)) return;
    await this.persistCursor(kind, externalId, next);
  }
}
