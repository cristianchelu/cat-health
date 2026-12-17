import type { Json } from './mockCloud.ts';

/**
 * How far captured times move so the newest lands at `now`. Times and `now`
 * are in whatever unit the vendor writes them in.
 */
export function shiftToNow(times: readonly number[], now: number): number {
  return times.length > 0 ? now - Math.max(...times) : 0;
}

/** `record` with each numeric time under `keys` moved by `shift`. */
export function shifted(
  record: Json,
  keys: readonly string[],
  shift: number,
): Json {
  const moved = { ...record };
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'number') moved[key] = value + shift;
  }
  return moved;
}

/**
 * Each mock device's live state by id, which a scenario changes the way a
 * sensor reading or a lost connection would.
 */
export class LiveStates {
  private readonly states: Map<string, Json>;

  constructor(initial: Iterable<readonly [string, Json]>) {
    this.states = new Map(initial);
  }

  ids(): string[] {
    return [...this.states.keys()];
  }

  has(id: string): boolean {
    return this.states.has(id);
  }

  get(id: string): Json | undefined {
    return this.states.get(id);
  }

  /** Lays `fields` over a device's state, starting one it did not have. */
  patch(id: string, fields: Json): void {
    this.states.set(id, { ...this.states.get(id), ...fields });
  }
}
