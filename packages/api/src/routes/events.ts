import type { ExpressionBuilder, Kysely } from 'kysely';
import { differenceInDays } from 'date-fns';

import {
  POSITIVE_ATTRIBUTION_SOURCES,
  DeleteEventParamsSchema,
  DeleteEventResponseSchema,
  GetEventSchema,
  GetEventWithChildrenSchema,
  GetEventsQuerySchema,
  GetFirstEventQuerySchema,
  GetFirstEventResponseSchema,
  GetEventsResponseSchema,
  PatchEventParamsSchema,
  PatchEventRequestSchema,
  PostEventRequestSchema,
  WeightTrendParamsSchema,
  WeightTrendQuerySchema,
  WeightTrendsResponseSchema,
  GetEventMediaResponseSchema,
  WaterTrendParamsSchema,
  WaterTrendQuerySchema,
  WaterTrendsResponseSchema,
  FoodTrendParamsSchema,
  FoodTrendQuerySchema,
  FoodTrendsResponseSchema,
  LitterboxTrendParamsSchema,
  LitterboxTrendQuerySchema,
  LitterboxTrendsResponseSchema,
  TREND_WINDOW_MAX_DAYS,
  PutEventAttachmentsRequestSchema,
  EventHistoryParamsSchema,
  GetEventHistoryResponseSchema,
  PostEventUndoBodySchema,
  PostEventUndoResponseSchema,
  allowsTimestampPrecision,
  isStatedTime,
} from 'shared';

import type {
  FastifyPluginAsyncTypebox,
  Static,
} from '@fastify/type-provider-typebox';
import { MediaManager } from '../services/media/MediaManager.ts';
import {
  deriveMealNutrients,
  syncMealMoisture,
} from '../services/food/enrichFoodIntake.ts';
import {
  deleteEvent,
  moveThroughSaves,
  recordAnswer,
  saveEdit,
} from '../services/history/changeEvent.ts';
import { loadHistory } from '../services/history/eventHistory.ts';
import type { EventState } from '../services/history/eventState.ts';
import { savesOf } from '../services/history/replay.ts';
import { isVisitWeight } from '../services/litterbox/visitWeight.ts';
import { analyzeStoredVisit } from '../services/devices/providers/esphome/analyzeLitterboxUse.ts';
import { loadLitterboxTrends } from '../services/litterbox/litterboxAnalytics.ts';
import {
  buildFoodTrends,
  buildWaterTrends,
} from '../services/analytics/dailyMetricTrends.ts';
import { loadWeightTrends } from '../services/analytics/weightTrends.ts';
import {
  couldBePet,
  needsAttention,
} from '../services/events/eventAttention.ts';
import { withoutDeclarations } from '../services/events/eventCategory.ts';
import {
  attachUploads,
  heldUploadsFor,
  setEventAttachments,
  withAttachmentFiles,
} from '../services/media/eventAttachments.ts';
import { checkTargetWrite } from '../services/nutrition/targetWriteGuard.ts';

import type { EventCauseDTO, GetEventListItemDTO } from 'shared';
import { parseStoredEventData } from '../database/types/storedEventData.ts';
import {
  EVENT_LIST_COLUMNS,
  eventDataFromDto,
  requireSerializedEventRow,
  serializeEventListRow,
  serializeEventRow,
} from './mappers/events.ts';
import {
  attributionColumns,
  attributionColumnsFromRequest,
} from '../domain/eventAttribution.ts';
import type { Database } from '../database/index.ts';
import type { EventData } from '../domain/events.ts';
import {
  assertPresenceWriteAllowed,
  fetchClosedPetIds,
} from '../services/events/petPresence.ts';
import {
  Http400BadRequestSchema,
  Http404NotFoundSchema,
  Http409ConflictSchema,
} from './httpErrorSchemas.ts';

const EVENT_NOT_FOUND: Static<typeof Http404NotFoundSchema> = {
  statusCode: 404,
  error: 'Not Found',
  message: 'Event not found',
};

const VISIT_WEIGHT_REFUSED: Static<typeof Http409ConflictSchema> = {
  statusCode: 409,
  error: 'Conflict',
  message: "A visit's cat weight is saved on the visit, as cat_weight_g",
};

/** Every medium linked to the event, oldest first, device stills and attachments alike. */
async function eventMedia(db: Kysely<Database>, eventId: number) {
  const media = await db
    .selectFrom('media_link')
    .innerJoin('media', 'media.id', 'media_link.media_id')
    .where('media_link.entity_type', '=', 'event')
    .where('media_link.entity_id', '=', String(eventId))
    // `media_link` knows nothing of the event, so one that is deleted is asked for here.
    .where(({ exists, selectFrom }) =>
      exists(selectFrom('event').select('event.id').where('id', '=', eventId)),
    )
    .select([
      'media.id',
      'media.created_at',
      'media.file_path',
      'media.mime_type',
      'media.file_size',
      'media.description',
      'media.metadata',
      'media_link.relation',
    ])
    .orderBy('media.created_at', 'asc')
    .orderBy('media.id', 'asc')
    .execute();

  return media.map((m) => ({
    ...m,
    metadata:
      typeof m.metadata === 'string' ? JSON.parse(m.metadata) : m.metadata,
  }));
}

/**
 * The note a save leaves. An empty string clears it, as null does; the same
 * text keeps the time it was written.
 */
function editedNote(
  text: string | null,
  current: EventState['note'],
): EventState['note'] {
  if (!text) return null;
  if (text === current?.text) return current;
  return { text, written_at: new Date().toISOString() };
}

/** A weight a person entered is theirs, so no re-run takes it anew. */
function editedWeight(grams: number | null): EventState['cat_weight'] {
  if (grams === null) return null;
  return { grams, reviewed: true };
}

/** `data` as a save leaves it: a meal's nutrients follow its grams and food. */
function editedData(
  db: Kysely<Database>,
  data: EventData,
  current: EventData,
): EventData | Promise<EventData> {
  if (data.type !== 'food_intake') return data;
  return deriveMealNutrients(
    db,
    data,
    current.type === 'food_intake' ? current.amount : undefined,
  );
}

type EventListFilters = Static<typeof GetEventsQuerySchema> &
  Partial<Pick<Static<typeof GetFirstEventQuerySchema>, 'order'>>;

/**
 * One page of `GET /events` and the count of every row its filters match,
 * both built on the same filtered `event` source so they cannot disagree.
 */
function eventListQueries(
  db: Kysely<Database>,
  filters: EventListFilters,
  closedPetIds: readonly number[],
) {
  const {
    pet_id,
    caused_by,
    attributed_by,
    device_id,
    startTime,
    endTime,
    limit = 100,
    offset = 0,
    includeChildren = false,
    human_reviewed,
    pet_confirmed,
    needs_attention,
    order = 'desc',
    eventType,
  } = filters;

  let matching = db.selectFrom('event');

  if (!includeChildren) {
    matching = matching.where('parent_event_id', 'is', null);
  }

  if (pet_id !== undefined) {
    matching = matching.where((eb) =>
      needs_attention ? couldBePet(eb, pet_id) : eb('pet_id', '=', pet_id),
    );
  } else if (closedPetIds.length > 0) {
    // A closed profile's history stays out of shared timelines; asking for
    // the pet by id still returns it. See `isProfileClosed`.
    matching = matching.where((eb: ExpressionBuilder<Database, 'event'>) =>
      eb.or([
        eb('pet_id', 'is', null),
        eb('pet_id', 'not in', [...closedPetIds]),
      ]),
    );
  }

  if (caused_by !== undefined) {
    matching = matching.where('caused_by', '=', caused_by);
  }

  if (attributed_by !== undefined) {
    matching = matching.where('attributed_by', '=', attributed_by);
  }

  if (device_id !== undefined) {
    matching = matching.where('device_id', '=', device_id);
  }

  if (human_reviewed !== undefined) {
    matching = matching.where('human_reviewed', '=', human_reviewed);
  }

  if (pet_confirmed !== undefined) {
    // A pet is confirmed, as a recognizer's reference photo needs it to be,
    // when the event names one and a person reviewed it or a source that knows
    // the pet named it. The null check on `attributed_by` keeps the negation
    // two-valued, since `NULL IN (…)` is NULL.
    const confirmed = (eb: ExpressionBuilder<Database, 'event'>) =>
      eb.and([
        eb('pet_id', 'is not', null),
        eb.or([
          eb('human_reviewed', '=', true),
          eb.and([
            eb('attributed_by', 'is not', null),
            eb('attributed_by', 'in', POSITIVE_ATTRIBUTION_SOURCES),
          ]),
        ]),
      ]);
    matching = matching.where((eb) =>
      pet_confirmed ? confirmed(eb) : eb.not(confirmed(eb)),
    );
  }

  if (needs_attention !== undefined) {
    matching = matching.where((eb) =>
      needs_attention ? needsAttention(eb) : eb.not(needsAttention(eb)),
    );
  }

  // Asking for a type gets that type; a plain list is of what happened.
  if (eventType !== undefined) {
    matching = matching.where('type', '=', eventType);
  } else {
    matching = matching.where(withoutDeclarations);
  }

  if (startTime !== undefined) {
    matching = matching.where('timestamp', '>=', new Date(startTime));
  }

  if (endTime !== undefined) {
    matching = matching.where('timestamp', '<=', new Date(endTime));
  }

  return {
    page: matching
      .select(EVENT_LIST_COLUMNS)
      .orderBy('timestamp', order)
      .limit(limit)
      .offset(offset),
    count: matching.select(db.fn.count<number>('id').as('count')),
  };
}

/**
 * The total a page already proves: a page that is short and not past the end
 * holds the last matching row. Null when only a count can tell.
 */
function totalShownByPage(
  offset: number,
  limit: number,
  rows: number,
): number | null {
  if (rows >= limit) return null;
  if (rows === 0 && offset > 0) return null;
  return offset + rows;
}

const eventRoutes: FastifyPluginAsyncTypebox = async (fastify) => {
  const { db } = fastify;
  const mediaManager = new MediaManager(db);
  fastify.get(
    '/water-trends/:petId',
    {
      schema: {
        params: WaterTrendParamsSchema,
        querystring: WaterTrendQuerySchema,
        response: {
          '200': WaterTrendsResponseSchema,
        },
      },
    },
    async (request) => {
      const { petId } = request.params;
      const { days = 7, timezone = 'UTC' } = request.query;

      return buildWaterTrends(db, petId, days, timezone);
    },
  );

  fastify.get(
    '/food-trends/:petId',
    {
      schema: {
        params: FoodTrendParamsSchema,
        querystring: FoodTrendQuerySchema,
        response: {
          '200': FoodTrendsResponseSchema,
        },
      },
    },
    async (request) => {
      const { petId } = request.params;
      const { days = 7, timezone = 'UTC' } = request.query;

      return buildFoodTrends(db, petId, days, timezone);
    },
  );

  fastify.get(
    '/litterbox-trends/:petId',
    {
      schema: {
        params: LitterboxTrendParamsSchema,
        querystring: LitterboxTrendQuerySchema,
        response: {
          '200': LitterboxTrendsResponseSchema,
          '400': Http400BadRequestSchema,
        },
      },
    },
    async (request, reply) => {
      const { petId } = request.params;
      const {
        startTime,
        endTime,
        timezone = 'UTC',
        detail = false,
      } = request.query;
      const start = new Date(startTime);
      const end = new Date(endTime);
      if (differenceInDays(end, start) > TREND_WINDOW_MAX_DAYS) {
        return reply.code(400).send({
          statusCode: 400,
          error: 'Bad Request',
          message: `A trend spans at most ${TREND_WINDOW_MAX_DAYS} days`,
        });
      }

      return loadLitterboxTrends(db, {
        petId,
        startTime: start,
        endTime: end,
        timezone,
        includeDetails: detail,
        onInvalidRow: (eventId) =>
          fastify.log.warn(
            { eventId },
            'Skipping invalid litterbox event in trends',
          ),
      });
    },
  );

  fastify.get(
    '/weight-trends/:petId',
    {
      schema: {
        params: WeightTrendParamsSchema,
        querystring: WeightTrendQuerySchema,
        response: {
          '200': WeightTrendsResponseSchema,
        },
      },
    },
    async (request) => {
      const { petId } = request.params;
      const { days = 30, timezone = 'UTC' } = request.query;

      return loadWeightTrends(db, petId, days, timezone);
    },
  );

  fastify.get(
    '/:eventId/media',
    {
      schema: {
        params: PatchEventParamsSchema,
        response: {
          '200': GetEventMediaResponseSchema,
        },
      },
    },
    async (request) => {
      const { eventId } = request.params;

      return eventMedia(db, eventId);
    },
  );

  fastify.get(
    '/',
    {
      schema: {
        querystring: GetEventsQuerySchema,
        response: {
          '200': GetEventsResponseSchema,
        },
      },
    },
    async (request) => {
      const { pet_id, limit = 100, offset = 0 } = request.query;
      const closedPetIds =
        pet_id === undefined ? await fetchClosedPetIds(db) : [];
      const { page, count } = eventListQueries(db, request.query, closedPetIds);

      const events = await page.execute();
      let total = totalShownByPage(offset, limit, events.length);
      if (total === null) {
        const counted = await count.executeTakeFirst();
        total = counted?.count ?? 0;
      }
      const hasMore = offset + events.length < total;
      const serializedEvents: GetEventListItemDTO[] = [];
      for (const event of events) {
        const serialized = serializeEventListRow(event);
        if (!serialized) {
          fastify.log.warn(
            { eventId: event.id },
            'Skipping event with invalid stored data',
          );
          continue;
        }
        serializedEvents.push(serialized);
      }

      return {
        data: serializedEvents,
        total,
        limit,
        offset,
        hasMore,
      };
    },
  );

  // Answers from the first match alone; the list above also counts them all.
  fastify.get(
    '/first',
    {
      schema: {
        querystring: GetFirstEventQuerySchema,
        response: {
          '200': GetFirstEventResponseSchema,
        },
      },
    },
    async (request) => {
      const closedPetIds =
        request.query.pet_id === undefined ? await fetchClosedPetIds(db) : [];
      const { page } = eventListQueries(
        db,
        { ...request.query, limit: 1 },
        closedPetIds,
      );
      const event = await page.executeTakeFirst();
      return { timestamp: event?.timestamp.toISOString() ?? null };
    },
  );

  fastify.get(
    '/:eventId',
    {
      schema: {
        params: PatchEventParamsSchema,
        response: {
          '200': GetEventWithChildrenSchema,
          '404': Http404NotFoundSchema,
        },
      },
    },
    async (request, reply) => {
      const { eventId } = request.params;

      const [event, children] = await Promise.all([
        db
          .selectFrom('event')
          .selectAll()
          .where('id', '=', eventId)
          .where('parent_event_id', 'is', null)
          .executeTakeFirst(),
        db
          .selectFrom('event')
          .selectAll()
          .where('parent_event_id', '=', eventId)
          .orderBy('id')
          .execute(),
      ]);

      if (!event) {
        return reply.code(404).send(EVENT_NOT_FOUND);
      }

      const serializedEvent = requireSerializedEventRow(event);
      const serializedChildren = children.flatMap((child) => {
        const serialized = serializeEventRow(child);
        if (serialized) return [serialized];
        fastify.log.warn(
          { eventId: child.id, parentEventId: event.id },
          'Skipping invalid child event',
        );
        return [];
      });
      return {
        ...serializedEvent,
        children: serializedChildren,
      };
    },
  );

  fastify.post(
    '/',
    {
      schema: {
        body: PostEventRequestSchema,
        response: {
          '200': GetEventSchema,
          '400': Http400BadRequestSchema,
          '409': Http409ConflictSchema,
        },
      },
    },
    async (request, reply) => {
      const {
        pet_id,
        caused_by,
        device_id,
        data,
        parent_event_id,
        timestamp: bodyTimestamp,
        timestamp_precision: bodyPrecision,
        human_reviewed,
        note,
        attachments = [],
      } = request.body;

      // Anything posted through the API is someone entering it by hand;
      // device paths write their own events directly.
      const attribution = attributionColumnsFromRequest({
        pet_id,
        caused_by,
        source: 'manual',
      });
      if (attribution === 'invalid') {
        return reply.code(400).send({
          statusCode: 400,
          error: 'Bad Request',
          message: 'pet_id may only be set when caused_by is "pet"',
        });
      }

      const storedEventData: EventData = eventDataFromDto(data);

      const timestampPrecision = bodyPrecision ?? null;
      if (
        timestampPrecision !== null &&
        !(
          isStatedTime(storedEventData.type, device_id ?? null) &&
          allowsTimestampPrecision(storedEventData.type, timestampPrecision)
        )
      ) {
        return reply.code(400).send({
          statusCode: 400,
          error: 'Bad Request',
          message: `A ${storedEventData.type} event cannot have a ${timestampPrecision}-precision time`,
        });
      }

      const eventTimestamp =
        bodyTimestamp != null ? new Date(bodyTimestamp) : new Date();

      // `pet_id` is required on POST, so one that names no pet and gives no
      // cause has not answered who it was.
      const columns =
        attribution && (attribution.pet_id !== null || caused_by !== undefined)
          ? attribution
          : attributionColumns('unknown', null, null);

      const isPartOfVisit = await isVisitWeight(db, {
        data: storedEventData,
        parent_event_id: parent_event_id || null,
      });
      if (isPartOfVisit) return reply.code(409).send(VISIT_WEIGHT_REFUSED);

      checkTargetWrite(storedEventData, null);
      await assertPresenceWriteAllowed(db, {
        incoming: { petId: columns.pet_id, data: storedEventData },
        existing: null,
      });

      const held = await heldUploadsFor(attachments);

      // One transaction: the meal, its nutrients, its moisture child and its
      // attachments land together or not at all — a failed enrichment must not
      // leave a bare row behind for a retry to duplicate.
      const result = await withAttachmentFiles(
        db,
        mediaManager,
        async (trx, files) => {
          const row = await trx
            .insertInto('event_record')
            .values({
              parent_event_id: parent_event_id || null,
              ...columns,
              device_id,
              timestamp: eventTimestamp,
              recorded_at: new Date(),
              timestamp_precision: timestampPrecision,
              data:
                storedEventData.type === 'food_intake'
                  ? await deriveMealNutrients(trx, storedEventData)
                  : storedEventData,
              raw_data: null,
              human_reviewed,
              ...(note ? { note, note_updated_at: new Date() } : {}),
            })
            .returningAll()
            .executeTakeFirstOrThrow();

          if (row.data.type === 'food_intake') {
            await syncMealMoisture(trx, row, row.data, { amount: true });
          }

          await attachUploads(
            trx,
            files,
            mediaManager,
            row.id,
            attachments,
            held,
          );
          return row;
        },
      );

      return requireSerializedEventRow(result);
    },
  );

  fastify.put(
    '/:eventId/attachments',
    {
      schema: {
        params: PatchEventParamsSchema,
        body: PutEventAttachmentsRequestSchema,
        response: {
          '200': GetEventMediaResponseSchema,
          '400': Http400BadRequestSchema,
          '404': Http404NotFoundSchema,
        },
      },
    },
    async (request, reply) => {
      const { eventId } = request.params;
      const event = await db
        .selectFrom('event')
        .select('id')
        .where('id', '=', eventId)
        .executeTakeFirst();
      if (!event) return reply.code(404).send(EVENT_NOT_FOUND);

      await withAttachmentFiles(db, mediaManager, (trx, files) =>
        setEventAttachments(
          trx,
          files,
          mediaManager,
          eventId,
          request.body.attachments,
        ),
      );
      return eventMedia(db, eventId);
    },
  );

  fastify.post(
    '/:eventId/analyze',
    {
      schema: {
        params: PatchEventParamsSchema,
        response: {
          '200': GetEventSchema,
          '400': Http400BadRequestSchema,
          '404': Http404NotFoundSchema,
        },
      },
    },
    async (request, reply) => {
      const { eventId } = request.params;

      const eventRow = await db
        .selectFrom('event')
        .selectAll()
        .where('id', '=', eventId)
        .where('parent_event_id', 'is', null)
        .executeTakeFirst();

      if (!eventRow) {
        return reply.code(404).send(EVENT_NOT_FOUND);
      }

      const existingData = parseStoredEventData(eventRow.data);
      if (existingData?.type !== 'litterbox_use') {
        return reply.code(400).send({
          statusCode: 400,
          error: 'Bad Request',
          message: 'Only litterbox_use events can be analyzed',
        });
      }
      const result = await analyzeStoredVisit(db, {
        timestamp: eventRow.timestamp,
        raw_data: eventRow.raw_data,
        duration: existingData.duration,
      });

      if (!result.ok) {
        const message =
          result.error === 'no_raw_data' || result.error === 'decode_failed'
            ? 'Missing or invalid litterbox raw_data'
            : 'Analysis failed';
        return reply.code(400).send({
          statusCode: 400,
          error: 'Bad Request',
          message,
        });
      }

      const analyzed = await recordAnswer(db, eventId, result.answer);
      if (!analyzed) return reply.code(404).send(EVENT_NOT_FOUND);

      const { row } = analyzed;
      if (!row.human_reviewed) return requireSerializedEventRow(row);
      // A reviewed visit is stored as it was, but its trace can still be drawn.
      return requireSerializedEventRow({
        ...row,
        data: { ...existingData, ...result.trace },
      });
    },
  );

  fastify.patch(
    '/:eventId',
    {
      schema: {
        params: PatchEventParamsSchema,
        body: PatchEventRequestSchema,
        response: {
          '200': GetEventSchema,
          '400': Http400BadRequestSchema,
          '404': Http404NotFoundSchema,
          '409': Http409ConflictSchema,
        },
      },
    },
    async (request, reply) => {
      const { eventId } = request.params;
      const body = request.body;

      const existing = await db
        .selectFrom('event')
        .select(['id', 'pet_id', 'device_id', 'parent_event_id', 'data'])
        .where('id', '=', eventId)
        .executeTakeFirst();

      if (!existing) {
        return reply.code(404).send(EVENT_NOT_FOUND);
      }
      if (await isVisitWeight(db, existing)) {
        return reply.code(409).send(VISIT_WEIGHT_REFUSED);
      }

      // SQLite re-checks all FK columns on UPDATE. Orphaned references (e.g. device removed while
      // foreign_keys were off, or manual DB edits) would make any PATCH fail with SQLITE_CONSTRAINT_FOREIGNKEY
      // even when the client only updates `data`. Clear broken references before applying the patch.
      const fkRepair: {
        pet_id?: null;
        caused_by?: EventCauseDTO;
        attributed_by?: null;
        device_id?: null;
        parent_event_id?: null;
      } = {};

      if (existing.pet_id != null) {
        const ok = await db
          .selectFrom('pet')
          .select('id')
          .where('id', '=', existing.pet_id)
          .executeTakeFirst();
        // A deleted pet takes its attribution with it: the event drops back to
        // unresolved rather than to a non-pet cause, because a missing pet row
        // says nothing about what caused the event. Dropping `caused_by` to
        // 'unknown' alongside is required, not cosmetic — 'pet' with a null
        // `pet_id` would otherwise claim we still know an animal did it.
        if (!ok) {
          fkRepair.pet_id = null;
          fkRepair.caused_by = 'unknown';
          fkRepair.attributed_by = null;
        }
      }
      if (existing.device_id != null) {
        const ok = await db
          .selectFrom('device')
          .select('id')
          .where('id', '=', existing.device_id)
          .executeTakeFirst();
        if (!ok) fkRepair.device_id = null;
      }
      if (existing.parent_event_id != null) {
        const ok = await db
          .selectFrom('event')
          .select('id')
          .where('id', '=', existing.parent_event_id)
          .executeTakeFirst();
        if (!ok) fkRepair.parent_event_id = null;
      }

      // Only validate FK for a real pet row id (positive integer). 0 / NaN / null must not hit this lookup.
      if (body.pet_id !== undefined && body.pet_id !== null) {
        const p = body.pet_id;
        const validPetId = Number.isInteger(p) && p >= 1;
        if (validPetId) {
          const ok = await db
            .selectFrom('pet')
            .select('id')
            .where('id', '=', p)
            .executeTakeFirst();
          if (!ok) {
            return reply.code(400).send({
              statusCode: 400,
              error: 'Bad Request',
              message: 'pet_id does not exist',
            });
          }
        }
      }

      // `pet_id` and `caused_by` are one decision; never spread them from the
      // body separately or a half-update can contradict itself. A PATCH is a
      // person editing an event, so a cause they settle here is `manual`.
      const attribution = attributionColumnsFromRequest({
        pet_id: body.pet_id,
        caused_by: body.caused_by,
        source: 'manual',
      });
      if (attribution === 'invalid') {
        return reply.code(400).send({
          statusCode: 400,
          error: 'Bad Request',
          message: 'pet_id may only be set when caused_by is "pet"',
        });
      }

      // A note or review flag leaves who and what alone, so only a
      // change to the data or the pet goes through the presence guard.
      if (body.data !== undefined || attribution !== undefined) {
        checkTargetWrite(
          body.data !== undefined ? eventDataFromDto(body.data) : existing.data,
          existing.data,
        );
        await assertPresenceWriteAllowed(db, {
          incoming: {
            petId: attribution ? attribution.pet_id : existing.pet_id,
            data:
              body.data !== undefined
                ? eventDataFromDto(body.data)
                : existing.data,
          },
          existing: { petId: existing.pet_id, data: existing.data },
        });
      }

      const {
        data: patchEventData,
        human_reviewed,
        note,
        cat_weight_g,
        timestamp: patchTimestamp,
        timestamp_precision: patchPrecision,
      } = body;

      const type = (patchEventData ?? existing.data).type;
      if (patchTimestamp !== undefined || patchPrecision !== undefined) {
        if (!isStatedTime(type, existing.device_id)) {
          return reply.code(409).send({
            statusCode: 409,
            error: 'Conflict',
            message: "A device's reading time cannot be changed",
          });
        }
        if (
          patchPrecision !== undefined &&
          !allowsTimestampPrecision(type, patchPrecision)
        ) {
          return reply.code(400).send({
            statusCode: 400,
            error: 'Bad Request',
            message: `A ${type} event cannot have a ${patchPrecision}-precision time`,
          });
        }
      }

      if (cat_weight_g !== undefined && type !== 'litterbox_use') {
        return reply.code(400).send({
          statusCode: 400,
          error: 'Bad Request',
          message: 'Only a litterbox visit has a cat weight',
        });
      }

      // One transaction: a failed derivation rolls the whole patch back rather
      // than durably landing new grams under old calories.
      const result = await db.transaction().execute(async (trx) => {
        if (Object.keys(fkRepair).length > 0) {
          await trx
            .updateTable('event_record')
            .set(fkRepair)
            .where('id', '=', eventId)
            .execute();
        }
        return saveEdit(trx, eventId, async (state) => ({
          who: attribution ?? state.who,
          when: {
            timestamp:
              patchTimestamp !== undefined
                ? new Date(patchTimestamp).toISOString()
                : state.when.timestamp,
            precision:
              patchPrecision !== undefined
                ? patchPrecision
                : state.when.precision,
          },
          reviewed: human_reviewed ?? state.reviewed,
          note: note === undefined ? state.note : editedNote(note, state.note),
          data:
            patchEventData !== undefined
              ? await editedData(
                  trx,
                  eventDataFromDto(patchEventData),
                  state.data,
                )
              : state.data,
          cat_weight:
            cat_weight_g !== undefined
              ? editedWeight(cat_weight_g)
              : state.cat_weight,
        }));
      });
      if (!result) return reply.code(404).send(EVENT_NOT_FOUND);

      return requireSerializedEventRow(result);
    },
  );

  fastify.delete(
    '/:eventId',
    {
      schema: {
        params: DeleteEventParamsSchema,
        response: {
          '200': DeleteEventResponseSchema,
          '409': Http409ConflictSchema,
        },
      },
    },
    async (request, reply) => {
      const { eventId } = request.params;

      const target = await db
        .selectFrom('event')
        .select(['pet_id', 'data', 'parent_event_id'])
        .where('id', '=', eventId)
        .executeTakeFirst();
      if (target) {
        if (await isVisitWeight(db, target)) {
          return reply.code(409).send(VISIT_WEIGHT_REFUSED);
        }
        await assertPresenceWriteAllowed(db, {
          incoming: null,
          existing: { petId: target.pet_id, data: target.data },
        });
      }

      await db.transaction().execute((trx) => deleteEvent(trx, eventId));

      return { success: true };
    },
  );

  fastify.get(
    '/:eventId/history',
    {
      schema: {
        params: EventHistoryParamsSchema,
        response: {
          '200': GetEventHistoryResponseSchema,
          '404': Http404NotFoundSchema,
        },
      },
    },
    async (request, reply) => {
      const { eventId } = request.params;
      const [event, history] = await Promise.all([
        db
          .selectFrom('event_record')
          .select('deleted_at')
          .where('id', '=', eventId)
          .executeTakeFirst(),
        loadHistory(db, eventId),
      ]);
      if (!event) return reply.code(404).send(EVENT_NOT_FOUND);

      const { undone, undoable, redoable } = savesOf(history);
      return {
        deleted: event.deleted_at !== null,
        lines: history.map((line) => ({
          id: line.id,
          action: line.action,
          source: line.source,
          analyzer: line.analyzer,
          created_at: line.created_at.toISOString(),
          target_id: line.target_id,
          undone: undone.has(line.id),
        })),
        undo_id: undoable,
        redo_id: redoable,
      };
    },
  );

  for (const action of ['undo', 'redo'] as const) {
    fastify.post(
      `/:eventId/${action}`,
      {
        schema: {
          params: EventHistoryParamsSchema,
          body: PostEventUndoBodySchema,
          response: {
            '200': PostEventUndoResponseSchema,
            '400': Http400BadRequestSchema,
            '404': Http404NotFoundSchema,
            '409': Http409ConflictSchema,
          },
        },
      },
      async (request, reply) => {
        const row = await moveThroughSaves(
          db,
          request.params.eventId,
          action,
          request.body.target_id,
        );
        if (!row) return reply.code(404).send(EVENT_NOT_FOUND);
        return {
          event: row.deleted_at ? null : requireSerializedEventRow(row),
        };
      },
    );
  }
};

export default eventRoutes;
