/**
 * A PetKit timestamp as a Date. Records carry epoch seconds, but live state
 * has been seen in milliseconds too; 1e12 ms is 2001, so any realistic seconds
 * value sits below it and any realistic milliseconds value at or above it.
 */
export function fromPetKitEpoch(value: number): Date {
  return new Date(value >= 1_000_000_000_000 ? value : value * 1000);
}

export function toEpochSeconds(value: Date): number {
  return Math.floor(value.getTime() / 1000);
}
