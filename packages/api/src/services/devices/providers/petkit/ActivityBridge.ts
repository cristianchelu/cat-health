import type { EventBus } from '../../EventBus.ts';
import type { ResolvedPet } from './ingest/resolvePetId.ts';
import { resolvePetInTime } from './occupancy.ts';

export type ActivityKind = 'litter' | 'feeder';

export interface ActivitySession {
  deviceId: number;
  kind: ActivityKind;
  startedAt: Date;
  signalValue: number;
  resolvedPet?: ResolvedPet | null;
}

interface OccupancySignals {
  petInTime: number | null;
  eating: number | null;
  feeding: number | null;
}

// Force-close a session that never observed its occupied→empty transition
// (e.g. a missed/dropped refresh), so a stuck session can't block all future
// starts for the device.
const MAX_SESSION_AGE_MS = 20 * 60 * 1000;

function isPetInOccupied(petInTime: number | null | undefined): boolean {
  return petInTime != null && petInTime > 0;
}

// PetKit visit timestamps are epoch seconds, but live state fields have been
// observed as milliseconds too. Normalize to ms either way: 1e12 ms is year
// 2001, so any realistic seconds value (~1.7e9) is below it and any realistic
// ms value is above it.
function toEpochMillis(value: number): number {
  return value >= 1_000_000_000_000 ? value : value * 1000;
}

function isFeederActive(
  eating: number | null | undefined,
  feeding: number | null | undefined,
): boolean {
  return eating === 1 || feeding === 1;
}

export class ActivityBridge {
  private readonly sessions = new Map<number, ActivitySession>();
  private readonly previousSignals = new Map<number, OccupancySignals>();
  private readonly eventBus: EventBus;

  constructor(eventBus: EventBus) {
    this.eventBus = eventBus;
  }

  getSession(deviceId: number): ActivitySession | undefined {
    return this.sessions.get(deviceId);
  }

  setResolvedPet(deviceId: number, pet: ResolvedPet): void {
    const session = this.sessions.get(deviceId);
    if (!session) return;
    session.resolvedPet = pet;
  }

  clearDevice(deviceId: number): void {
    this.sessions.delete(deviceId);
    this.previousSignals.delete(deviceId);
  }

  updateLitterState(
    deviceId: number,
    state: {
      petInTime?: number | null;
      workState?: { petInTime?: number | null } | null;
    },
  ): void {
    this.expireStaleSession(deviceId);
    const previous = this.previousSignals.get(deviceId);
    const petInTime = resolvePetInTime(state);
    const wasOccupied = isPetInOccupied(previous?.petInTime);
    const isOccupied = isPetInOccupied(petInTime);

    if (!wasOccupied && isOccupied) {
      this.startSession(deviceId, 'litter', petInTime ?? Date.now());
    } else if (wasOccupied && !isOccupied) {
      this.endSession(deviceId);
    }

    this.previousSignals.set(deviceId, {
      petInTime,
      eating: previous?.eating ?? null,
      feeding: previous?.feeding ?? null,
    });
  }

  updateFeederState(
    deviceId: number,
    state: {
      eating?: number | null;
      feeding?: number | null;
    },
  ): void {
    this.expireStaleSession(deviceId);
    const previous = this.previousSignals.get(deviceId);
    const eating = state.eating ?? 0;
    const feeding = state.feeding ?? 0;
    const wasActive = isFeederActive(previous?.eating, previous?.feeding);
    const isActive = isFeederActive(eating, feeding);

    if (!wasActive && isActive) {
      this.startSession(deviceId, 'feeder', eating === 1 ? eating : feeding);
    } else if (wasActive && !isActive) {
      this.endSession(deviceId);
    }

    this.previousSignals.set(deviceId, {
      petInTime: previous?.petInTime ?? null,
      eating,
      feeding,
    });
  }

  private startSession(
    deviceId: number,
    kind: ActivityKind,
    signalValue: number,
  ): void {
    if (this.sessions.has(deviceId)) return;

    const startedAt =
      kind === 'litter' && signalValue > 0
        ? new Date(toEpochMillis(signalValue))
        : new Date();

    this.sessions.set(deviceId, {
      deviceId,
      kind,
      startedAt,
      signalValue,
    });

    this.eventBus.publish('device.activity.start', {
      deviceId,
      timestamp: startedAt,
    });
  }

  private expireStaleSession(deviceId: number): void {
    const session = this.sessions.get(deviceId);
    if (!session) return;
    if (Date.now() - session.startedAt.getTime() >= MAX_SESSION_AGE_MS) {
      this.endSession(deviceId);
    }
  }

  private endSession(deviceId: number): void {
    const session = this.sessions.get(deviceId);
    if (!session) return;

    const endedAt = new Date();
    this.sessions.delete(deviceId);

    this.eventBus.publish('device.activity.end', {
      deviceId,
      timestamp: endedAt,
    });
  }
}
