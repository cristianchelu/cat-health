import { requireShape } from '../../responseShape.ts';
import { RecordListResponseCheck } from '../responseSchemas.ts';

/**
 * The items of a record list and where they sit in the reply, whether the
 * cloud sent the list bare or wrapped in `{ list }`.
 */
export function readRecordList(
  value: unknown,
  request: string,
): { items: readonly unknown[]; path: string } {
  const reply = requireShape(RecordListResponseCheck, value, request);
  if (Array.isArray(reply)) return { items: reply, path: '' };
  return { items: reply.list ?? [], path: '/list' };
}

/** PetKit sends a pet id as a number on some endpoints and a string on others. */
export function readCloudPetId(value: unknown): string | null {
  if (value == null) return null;
  return String(value);
}

/** A device's fault code, or `null` for the empty code PetKit sends when there is no fault. */
export function readErrorCode(
  value: string | number | null | undefined,
): string | null {
  if (value == null || value === '' || value === 0) return null;
  return String(value);
}
