import { Type, type TSchema } from '@fastify/type-provider-typebox';

/**
 * Checks a cloud reply against compiled TypeBox schemas of the fields the code
 * reads. A reply whose shape no longer matches throws `ResponseShapeError`,
 * which a provider hands to account health at once; a list item that does not
 * match is skipped and reported, so the rest of the list is still read.
 */

/** Optional and nullable: clouds send absent and `null` interchangeably. */
export const Maybe = <S extends TSchema>(schema: S) =>
  Type.Optional(Type.Union([schema, Type.Null()]));

/** A compiled schema, as the checks below use one. */
export interface ResponseCheck<T> {
  Check(value: unknown): value is T;
  Errors(value: unknown): Array<{ instancePath: string; message: string }>;
}

/**
 * A reply whose shape no longer matches what the code reads: the cloud has
 * changed under us, so the account is unhealthy until it changes back or the
 * code catches up.
 */
export class ResponseShapeError extends Error {
  /** JSON path of the first mismatch, from the top of the reply. */
  readonly path: string;

  constructor(request: string, path: string, detail: string) {
    super(
      `${request} answered an unexpected shape at ${path || '/'}: ${detail}`,
    );
    this.name = 'ResponseShapeError';
    this.path = path;
  }
}

/** One list item dropped because it failed its check. */
export interface SkippedItem {
  /** The provider and request it came from, e.g. `PetLibro POST /device/list`. */
  request: string;
  /** JSON path of the first mismatch, from the top of the reply. */
  path: string;
  detail: string;
}

export type SkipItem = (path: string, detail: string) => void;

function firstError<T>(
  check: ResponseCheck<T>,
  value: unknown,
): { path: string; detail: string } {
  const [error] = check.Errors(value);
  return {
    path: error?.instancePath ?? '',
    detail: error?.message ?? 'does not match',
  };
}

/**
 * The value as `check` types it, or a `ResponseShapeError` naming `request`.
 * `path` is where the value sits in the reply, so the error names the whole path.
 */
export function requireShape<T>(
  check: ResponseCheck<T>,
  value: unknown,
  request: string,
  path = '',
): T {
  if (check.Check(value)) return value;
  const error = firstError(check, value);
  throw new ResponseShapeError(request, `${path}${error.path}`, error.detail);
}

/**
 * The item as `check` types it, or `undefined` after handing its first
 * mismatch to `skip`. `path` is where the item sits in the reply.
 */
export function validItem<T>(
  check: ResponseCheck<T>,
  item: unknown,
  path: string,
  skip: SkipItem,
): T | undefined {
  if (check.Check(item)) return item;
  const error = firstError(check, item);
  skip(`${path}${error.path}`, error.detail);
  return undefined;
}

/** The items that pass `check`; each one that does not is handed to `skip`. */
export function keepValidItems<T>(
  check: ResponseCheck<T>,
  items: readonly unknown[],
  path: string,
  skip: SkipItem,
): T[] {
  const kept: T[] = [];
  for (const [index, item] of items.entries()) {
    const valid = validItem(check, item, `${path}/${index}`, skip);
    if (valid !== undefined) kept.push(valid);
  }
  return kept;
}
