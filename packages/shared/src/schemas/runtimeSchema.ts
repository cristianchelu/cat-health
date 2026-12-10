import {
  Type,
  type Static,
  type TObject,
  type TSchema,
} from '@fastify/type-provider-typebox';
import Compile from 'typebox/compile';

const validators = new WeakMap<TSchema, ReturnType<typeof Compile>>();

function getValidator<S extends TSchema>(
  schema: S,
): ReturnType<typeof Compile> {
  const cached = validators.get(schema);
  if (cached) return cached;

  const validator = Compile(schema);
  validators.set(schema, validator);
  return validator;
}

/** The compiled validator's verdict, as a guard on the schema's static type. */
function matchesSchema<S extends TSchema>(
  schema: S,
  value: unknown,
): value is Static<S> {
  return getValidator(schema).Check(value);
}

export function parseWithSchema<S extends TSchema>(
  schema: S,
  value: unknown,
): Static<S> | undefined {
  return matchesSchema(schema, value) ? value : undefined;
}

export function requireWithSchema<S extends TSchema>(
  schema: S,
  value: unknown,
  label: string,
): Static<S> {
  if (!matchesSchema(schema, value)) {
    const errors = getValidator(schema).Errors(value);
    throw new Error(`Invalid ${label}: ${JSON.stringify([...errors])}`);
  }
  return value;
}

/** A schema accepting exactly `values`, typed as their union, so a list owned elsewhere stays the only copy. */
export function literalUnion<Value extends string>(values: readonly Value[]) {
  return Type.Unsafe<Value>(
    Type.Union(values.map((value) => Type.Literal(value))),
  );
}

/** Whether `schema` lets an object leave `key` out. */
export function isOptionalKey(schema: TObject, key: string): boolean {
  return !(schema.required ?? []).includes(key);
}
