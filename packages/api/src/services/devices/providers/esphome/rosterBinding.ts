import { Type } from '@fastify/type-provider-typebox';
import {
  ServiceArgType,
  type ServiceCallResult,
  type ServiceEntity,
} from 'esphome-client';
import { requireWithSchema } from 'shared';

import { InvalidControlValueError } from '../../control/composeControlSurface.ts';
import type { RosterBinding } from '../../control/types.ts';
import {
  answersCalls,
  answersWithData,
  type UserActionCaller,
  type UserActionWrite,
} from './userActionControls.ts';

const GET_CATS = 'get_cats';
const SET_CAT_WEIGHT = 'set_cat_weight';

/** The box answers from memory, and a settings page may be waiting on it. */
export const GET_CATS_TIMEOUT_MS = 5_000;

/** What `get_cats` answers. Weights are in kilograms, 0 when none is stored. */
const CatsAnswerSchema = Type.Object({
  match_tolerance: Type.Number({ minimum: 0 }),
  cats: Type.Array(
    Type.Object({
      id: Type.Integer({ minimum: 1 }),
      name: Type.String(),
      weight: Type.Number({ minimum: 0 }),
    }),
  ),
});

const argOfType = (
  service: ServiceEntity,
  name: string,
  type: ServiceArgType,
) => service.args.some((arg) => arg.name === name && arg.type === type);

const listsCats = (service: ServiceEntity) =>
  service.name === GET_CATS &&
  service.args.length === 0 &&
  answersWithData(service);

const setsCatWeight = (service: ServiceEntity) =>
  service.name === SET_CAT_WEIGHT &&
  service.args.length === 2 &&
  argOfType(service, 'cat', ServiceArgType.INT) &&
  argOfType(service, 'weight', ServiceArgType.FLOAT) &&
  answersCalls(service);

function readAnswer({
  success,
  errorMessage,
  responseData,
}: ServiceCallResult) {
  if (!success) throw new Error(errorMessage || 'the device refused');
  const json: unknown = JSON.parse(responseData?.toString('utf8') ?? '');
  return requireWithSchema(CatsAnswerSchema, json, `${GET_CATS} answer`);
}

/**
 * The litterbox's cats as a pet roster, when the firmware offers `get_cats()`
 * and a `set_cat_weight(cat, weight)` that answers. Both are then claimed, so
 * they are not offered on their own as well.
 *
 * A cat goes by its name. Its number is its place in the firmware's list, so
 * a list put in another order would hand one cat's link to the next.
 */
export function buildRosterBinding(
  services: Iterable<ServiceEntity>,
  call: UserActionCaller,
): {
  roster: RosterBinding<UserActionWrite> | undefined;
  claimed: ReadonlySet<string>;
} {
  const listed = [...services];
  const getCats = listed.find(listsCats);
  const setCatWeight = listed.find(setsCatWeight);
  if (!getCats || !setCatWeight) {
    return { roster: undefined, claimed: new Set() };
  }

  /** Each cat's number, as last read. The next session starts without any. */
  let numbers = new Map<string, number>();

  return {
    roster: {
      async read() {
        const outcome = await call(getCats, [], {
          returnResponse: true,
          timeoutMs: GET_CATS_TIMEOUT_MS,
        });
        if (outcome.status !== 'answered') return null;
        let answer: ReturnType<typeof readAnswer>;
        try {
          answer = readAnswer(outcome.result);
        } catch (error) {
          console.warn(`[Litterbox] ${GET_CATS} gave no cats:`, error);
          return null;
        }
        const { cats, match_tolerance } = answer;
        numbers = new Map(cats.map(({ id, name }) => [name, id]));
        return {
          remotePets: cats.map(({ name }) => ({ id: name, name })),
          facets: {
            weight: {
              descriptor: { facet: 'weight', match_tolerance },
              observed: new Map(
                cats.map(({ name, weight }) => [
                  name,
                  weight === 0 ? null : Math.round(weight * 1000),
                ]),
              ),
            },
          },
        };
      },
      encode({ externalPetId, value }) {
        const number = numbers.get(externalPetId);
        if (number === undefined) {
          throw new InvalidControlValueError(
            `The litterbox has no cat named ${externalPetId}`,
          );
        }
        return [
          {
            type: 'action',
            name: SET_CAT_WEIGHT,
            args: setCatWeight.args.map((arg) =>
              arg.name === 'cat'
                ? { intValue: number }
                : { floatValue: value === null ? 0 : value / 1000 },
            ),
          },
        ];
      },
    },
    claimed: new Set([GET_CATS, SET_CAT_WEIGHT]),
  };
}
