import { type Static, Type } from '@fastify/type-provider-typebox';

/** A Thingino camera's device config: where it answers and the token its API takes. */
export const ThinginoConfigSchema = Type.Object(
  {
    origin: Type.String({ minLength: 1 }),
    token: Type.String({ minLength: 1 }),
  },
  { additionalProperties: true },
);
export type ThinginoConfig = Static<typeof ThinginoConfigSchema>;
