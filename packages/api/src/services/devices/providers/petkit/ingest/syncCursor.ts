// Per-device ingest cursors: the epoch-seconds completion time of the newest
// record handled for a device. A refresh only processes records inside a
// lookback window behind it, so a record the cloud files late is still seen;
// the unique (device, external id) index keeps a re-processed record stored once.

export const CURSOR_LOOKBACK_SECONDS = 15 * 60;

export function isWithinCursorWindow(
  completionSeconds: number | null,
  cursor: number | null,
  lookbackSeconds: number = CURSOR_LOOKBACK_SECONDS,
): boolean {
  if (completionSeconds == null) return false;
  if (cursor == null) return true;
  return completionSeconds >= cursor - lookbackSeconds;
}

export function advanceCursorSeconds(
  current: number | null,
  completionSeconds: number | null,
): number | null {
  if (completionSeconds == null) return current;
  if (current == null) return completionSeconds;
  return Math.max(current, completionSeconds);
}

/**
 * Lower-bound counterpart of `advanceCursorSeconds`: clamp the cursor at or
 * below a completion time. Used to hold the cursor on the oldest record whose
 * ingest failed, so `isWithinCursorWindow` (inclusive at the cursor itself)
 * re-covers it on the next refresh instead of skipping it forever.
 */
export function retreatCursorSeconds(
  current: number | null,
  completionSeconds: number | null,
): number | null {
  if (completionSeconds == null) return current;
  if (current == null) return completionSeconds;
  return Math.min(current, completionSeconds);
}
