import { isRecord } from 'shared';

/** Consecutive empty snapshots that count as a fault without the agent's word. */
export const EMPTY_SNAPSHOT_FAULT_LIMIT = 3;

/**
 * Whether the agent's `runtime/all` says the video streamer is running, or
 * null when this firmware does not report it. Either flag reading false wins:
 * a dead streamer leaves the agent answering with both of them false.
 */
export function parseStreamerRunning(runtimeAll: unknown): boolean | null {
  if (!isRecord(runtimeAll)) return null;
  const system = isRecord(runtimeAll.system) ? runtimeAll.system : {};
  const services = isRecord(runtimeAll.services) ? runtimeAll.services : {};
  const streaming = isRecord(services.streaming) ? services.streaming : {};
  const flags = [system.streamer_running, streaming.running].filter(
    (flag): flag is boolean => typeof flag === 'boolean',
  );
  if (flags.length === 0) return null;
  return flags.every(Boolean);
}

/**
 * Whether a camera is producing video, from the agent's report and from the
 * snapshots themselves. A frame proves the streamer is up whatever the agent
 * last said; a run of empty ones proves it is not, on firmware that never
 * says.
 */
export class StreamerHealth {
  private reported: boolean | null = null;
  private emptyStreak = 0;

  get faulted(): boolean {
    return (
      this.reported === false || this.emptyStreak >= EMPTY_SNAPSHOT_FAULT_LIMIT
    );
  }

  /** Whether the agent itself said the streamer is down. */
  get reportedDown(): boolean {
    return this.reported === false;
  }

  /** A null report keeps what is known: older firmware simply omits it. */
  report(running: boolean | null): void {
    if (running !== null) this.reported = running;
  }

  /** Returns true for the first empty frame of a run. */
  emptyFrame(): boolean {
    this.emptyStreak += 1;
    return this.emptyStreak === 1;
  }

  frame(): void {
    this.emptyStreak = 0;
    if (this.reported === false) this.reported = true;
  }
}
