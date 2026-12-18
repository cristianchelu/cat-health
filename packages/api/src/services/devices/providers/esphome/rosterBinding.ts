import {
  type Entity as EspHomeEntity,
  ServiceArgType,
  type ServiceEntity,
} from 'esphome-client';
import type { WeightFacetDescriptor } from 'shared';

import type { RosterBinding } from '../../control/types.ts';
import type { EntityValues } from './entityControls.ts';
import { objectIdFromName } from './entityIdentity.ts';
import type { UserActionWrite } from './userActionControls.ts';

const SET_CAT_WEIGHT = 'set_cat_weight';
const ACTIVITY = 'activity';

/** The firmware's cat slots, by the index `set_cat_weight` takes. */
const SLOTS = ['1', '2', '3', '4', '5'];

const weightDescriptor: WeightFacetDescriptor = {
  facet: 'weight',
  // The firmware's KNOWN_TOL: a visit matches the closest slot within 10 %.
  match_tolerance: 0.1,
  // The slot sensors publish kilograms to two decimals.
  resolution_g: 10,
  min_g: 1,
  // The firmware's own known-weight number goes up to 40 kg.
  max_g: 40_000,
};

const argOfType = (
  service: ServiceEntity,
  name: string,
  type: ServiceArgType,
) => service.args.some((arg) => arg.name === name && arg.type === type);

/**
 * The litterbox's cat slots as a pet roster, when the firmware offers
 * `set_cat_weight(cat, weight)`. That action is then claimed, so it is not
 * offered on its own as well.
 *
 * The roster cannot be read back. The firmware names each slot's weight
 * sensor after the cat name compiled into it, so nothing the device lists says
 * which sensor is which slot; every reconcile writes the record's value.
 */
export function buildRosterBinding(
  services: Iterable<ServiceEntity>,
  entities: Iterable<Pick<EspHomeEntity, 'key' | 'name' | 'objectId'>>,
): {
  roster: RosterBinding<UserActionWrite, EntityValues> | undefined;
  claimed: ReadonlySet<string>;
} {
  const service = [...services].find(
    (candidate) => candidate.name === SET_CAT_WEIGHT,
  );
  if (
    !service ||
    service.args.length !== 2 ||
    !argOfType(service, 'cat', ServiceArgType.INT) ||
    !argOfType(service, 'weight', ServiceArgType.FLOAT)
  ) {
    return { roster: undefined, claimed: new Set() };
  }

  const activity = [...entities].find(
    (entity) => (entity.objectId || objectIdFromName(entity.name)) === ACTIVITY,
  );

  return {
    roster: {
      remotePets: () => SLOTS,
      facets: {
        weight: {
          descriptor: () => weightDescriptor,
          // The firmware matches a visit against the slots when it ends, so a
          // write during one changes whom it is put down to.
          busy: (state) =>
            activity !== undefined && state.get(activity.key) === true,
          encode: (slot, grams) => [
            {
              type: 'action',
              name: SET_CAT_WEIGHT,
              args: service.args.map((arg) =>
                arg.name === 'cat'
                  ? { intValue: Number(slot) }
                  : { floatValue: grams === null ? 0 : grams / 1000 },
              ),
            },
          ],
        },
      },
    },
    claimed: new Set([SET_CAT_WEIGHT]),
  };
}
