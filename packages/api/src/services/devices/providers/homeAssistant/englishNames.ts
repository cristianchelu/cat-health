import { readFileSync } from 'node:fs';
import { isRecord } from 'shared';

/**
 * The app's English copy. Home Assistant entities are named from the same
 * keys the app labels them with, so the two never word one thing two ways.
 */
const ENGLISH: unknown = JSON.parse(
  readFileSync(
    new URL('../../../../../../ui/src/locales/en.json', import.meta.url),
    'utf8',
  ),
);

/** The English text of an i18n key such as `devices.signals.battery`, or undefined when there is none. */
export function englishText(key: string): string | undefined {
  let node: unknown = ENGLISH;
  for (const part of key.split('.')) {
    if (!isRecord(node)) return undefined;
    node = node[part];
  }
  return typeof node === 'string' ? node : undefined;
}
