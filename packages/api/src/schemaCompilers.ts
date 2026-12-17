import AjvCompiler from '@fastify/ajv-compiler';
import SerializerSelector from '@fastify/fast-json-stringify-compiler';

/**
 * Validators come from one Ajv pool for the whole process: it keys an Ajv
 * instance by external schemas and options, and Ajv caches what it compiles by
 * schema object, so an app built after the first compiles nothing. Passing a
 * factory marks the validator as custom, which skips Fastify's lowercasing of
 * a route's `headers` schema, so write those in lowercase.
 */
const buildValidator = AjvCompiler();

const compileSerializers = SerializerSelector();
const serializerPools = new Map<
  string,
  WeakMap<object, SerializerSelector.Serializer>
>();

/**
 * fast-json-stringify caches nothing, so every route returning the same
 * schema would compile it again, in every app. Serializers are pooled the way
 * the validators are: by external schemas and options, then by schema object.
 */
const buildSerializer: SerializerSelector.SerializerFactory = (
  externalSchemas,
  options,
) => {
  const compile = compileSerializers(externalSchemas, options);
  const key = JSON.stringify([externalSchemas, options]);
  const pool = serializerPools.get(key) ?? new WeakMap();
  serializerPools.set(key, pool);

  return (route) => {
    const { schema } = route;
    if (typeof schema !== 'object' || schema === null) return compile(route);
    const known = pool.get(schema);
    if (known) return known;
    const serializer = compile(route);
    pool.set(schema, serializer);
    return serializer;
  };
};

/** Fastify's `schemaController.compilersFactory`. */
export const schemaCompilers = { buildValidator, buildSerializer };
