import {
  GetFoodSchema,
  GetFoodsResponseSchema,
  GetFoodParamsSchema,
  PostFoodRequestSchema,
  PatchFoodRequestSchema,
  DeleteFoodParamsSchema,
  DeleteFoodResponseSchema,
} from 'shared';
import type {
  FastifyPluginAsyncTypebox,
  Static,
} from '@fastify/type-provider-typebox';
import type { GetFoodDTO } from 'shared';
import type { Food, FoodUpdate } from '../database/types/FoodTable.ts';
import { readFoodNutrients } from '../services/food/enrichFoodIntake.ts';
import { Http404NotFoundSchema } from './httpErrorSchemas.ts';

const FOOD_NOT_FOUND: Static<typeof Http404NotFoundSchema> = {
  statusCode: 404,
  error: 'Not Found',
  message: 'Food not found',
};

function toFoodResponse(row: Food): GetFoodDTO {
  return { ...row, nutrients: readFoodNutrients(row) };
}

const foodRoutes: FastifyPluginAsyncTypebox = async (fastify) => {
  const { db } = fastify;

  fastify.get(
    '/',
    {
      schema: {
        response: {
          '200': GetFoodsResponseSchema,
        },
      },
    },
    async () => {
      const rows = await db
        .selectFrom('food')
        .selectAll()
        .orderBy('name', 'asc')
        .execute();
      return rows;
    },
  );

  fastify.post(
    '/',
    {
      schema: {
        body: PostFoodRequestSchema,
        response: {
          '200': GetFoodSchema,
        },
      },
    },
    async (request) => {
      const body = request.body;
      const result = await db
        .insertInto('food')
        .values({
          name: body.name,
          brand: body.brand ?? null,
          food_type: body.food_type,
          barcode: body.barcode ?? null,
          moisture_percent: body.moisture_percent ?? null,
          calories_per_100g: body.calories_per_100g ?? null,
          nutrients: body.nutrients ?? null,
          serving_size_g: body.serving_size_g ?? null,
          notes: body.notes ?? null,
          created_at: Math.floor(Date.now() / 1000),
          updated_at: Math.floor(Date.now() / 1000),
        })
        .returningAll()
        .executeTakeFirstOrThrow();
      return toFoodResponse(result);
    },
  );

  fastify.get(
    '/:id',
    {
      schema: {
        params: GetFoodParamsSchema,
        response: {
          '200': GetFoodSchema,
          '404': Http404NotFoundSchema,
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params;
      const row = await db
        .selectFrom('food')
        .selectAll()
        .where('id', '=', id)
        .executeTakeFirst();
      if (!row) return reply.code(404).send(FOOD_NOT_FOUND);
      return toFoodResponse(row);
    },
  );

  fastify.patch(
    '/:id',
    {
      schema: {
        params: GetFoodParamsSchema,
        body: PatchFoodRequestSchema,
        response: {
          '200': GetFoodSchema,
          '404': Http404NotFoundSchema,
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params;
      const data = request.body;

      // Kysely leaves undefined columns out of the SET list.
      const update: FoodUpdate = {
        name: data.name,
        brand: data.brand,
        food_type: data.food_type,
        barcode: data.barcode,
        moisture_percent: data.moisture_percent,
        calories_per_100g: data.calories_per_100g,
        nutrients: data.nutrients,
        serving_size_g: data.serving_size_g,
        notes: data.notes,
      };

      if (Object.values(update).every((value) => value === undefined)) {
        const existing = await db
          .selectFrom('food')
          .selectAll()
          .where('id', '=', id)
          .executeTakeFirst();
        if (!existing) return reply.code(404).send(FOOD_NOT_FOUND);
        return toFoodResponse(existing);
      }

      const result = await db
        .updateTable('food')
        .set({ ...update, updated_at: Math.floor(Date.now() / 1000) })
        .where('id', '=', id)
        .returningAll()
        .executeTakeFirst();
      if (!result) return reply.code(404).send(FOOD_NOT_FOUND);
      return toFoodResponse(result);
    },
  );

  fastify.delete(
    '/:id',
    {
      schema: {
        params: DeleteFoodParamsSchema,
        response: {
          '200': DeleteFoodResponseSchema,
          '404': Http404NotFoundSchema,
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params;
      const existing = await db
        .selectFrom('food')
        .select('id')
        .where('id', '=', id)
        .executeTakeFirst();
      if (!existing) return reply.code(404).send(FOOD_NOT_FOUND);
      await db.deleteFrom('food').where('id', '=', id).execute();
      return { success: true };
    },
  );
};

export default foodRoutes;
