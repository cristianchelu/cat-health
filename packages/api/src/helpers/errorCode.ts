import { getStringValue, isRecord } from 'shared';

/** The `code` a Node system error carries, such as `ENOENT`, when there is one. */
export function errorCode(error: unknown): string | undefined {
  return isRecord(error) ? getStringValue(error, 'code') : undefined;
}
