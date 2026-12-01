/**
 * Where everything the Home Assistant account sends lives. `root` is the
 * broker connection's own topic root; `namespace` keeps two installations on
 * one broker from claiming the same Home Assistant identifiers.
 */
export interface HaTopicSpace {
  root: string;
  namespace: string;
  discoveryPrefix: string;
  accountId: number;
}

/** Home Assistant identifiers take letters, digits, `_` and `-` only. */
export function haNamespace(topicPrefix: string): string {
  return topicPrefix.replace(/[^a-zA-Z0-9_-]+/g, '_');
}

export const hubObjectId = (space: HaTopicSpace) => `${space.namespace}_hub`;
export const petObjectId = (space: HaTopicSpace, petId: number) =>
  `${space.namespace}_pet_${petId}`;
export const deviceObjectId = (space: HaTopicSpace, deviceId: number) =>
  `${space.namespace}_device_${deviceId}`;

export const configTopic = (space: HaTopicSpace, objectId: string) =>
  `${space.discoveryPrefix}/device/${objectId}/config`;

export const petStateTopic = (space: HaTopicSpace, petId: number) =>
  `${space.root}/pets/${petId}/state`;
export const deviceStateTopic = (space: HaTopicSpace, deviceId: number) =>
  `${space.root}/devices/${deviceId}/state`;
export const deviceCameraTopic = (space: HaTopicSpace, deviceId: number) =>
  `${space.root}/devices/${deviceId}/camera`;

/**
 * Says whether this account is publishing at all. The broker's own
 * availability only speaks for the connection, which outlives an account that
 * was switched off.
 */
export const publisherAvailabilityTopic = (space: HaTopicSpace) =>
  `${space.root}/publishers/${space.accountId}/availability`;

/** The part of an entity id Home Assistant would derive from a name. */
export function haSlug(name: string): string {
  const slug = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return slug === '' ? 'unnamed' : slug;
}
