import type { ExpressionBuilder, Kysely } from 'kysely';
import { subDays } from 'date-fns';
import { formatInTimeZone } from 'date-fns-tz';

import {
  DeleteEventParamsSchema,
  DeleteEventResponseSchema,
  GetEventSchema,
  GetEventWithChildrenSchema,
  GetEventsQuerySchema,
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
  PutEventAttachmentsRequestSchema,
  allowsTimestampPrecision,
  isStatedTime,
} from 'shared';

import type {
  FastifyPluginAsyncTypebox,
  Static,
} from '@fastify/type-provider-typebox';
import { MediaManager } from '../services/media/MediaManager.ts';
import { reconcileFoodIntakeDerived } from '../services/food/enrichFoodIntake.ts';
import { computeLitterboxAnalysisData } from '../services/devices/providers/esphome/analyzeLitterboxUse.ts';
import { buildLitterboxTrendResult } from '../services/litterbox/litterboxAnalytics.ts';
import {
  buildFoodTrends,
  buildWaterTrends,
} from '../services/analytics/dailyMetricTrends.ts';
import {
  bucketsToUntrackedIntervals,
  computeUntrackedBuckets,
} from '../services/analytics/trendCoverage.ts';
import { isBucketTracked } from '../services/analytics/analyticsCoverage.ts';
import { withoutDeclarations } from '../services/events/eventCategory.ts';
import { eventAndDescendantIds } from '../services/events/eventTree.ts';
import { releaseEventMedia } from '../services/media/releaseEventMedia.ts';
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

/** Every medium linked to the event, oldest first, device stills and attachments alike. */
async function eventMedia(db: Kysely<Database>, eventId: number) {
  const media = await db
    .selectFrom('media_link')
    .innerJoin('media', 'media.id', 'media_link.media_id')
    .where('media_link.entity_type', '=', 'event')
    .where('media_link.entity_id', '=', String(eventId))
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
        },
      },
    },
    async (request) => {
      const { petId } = request.params;
      const {
        startTime,
        endTime,
        timezone = 'UTC',
        detail = false,
      } = request.query;

      const startDate = new Date(startTime);
      const endDate = new Date(endTime);

      const [litterboxEvents, untrackedDayBuckets] = await Promise.all([
        db
          .selectFrom('event')
          .selectAll()
          .where('pet_id', '=', petId)
          .where('type', '=', 'litterbox_use')
          .where('timestamp', '>=', startDate)
          .where('timestamp', '<=', endDate)
          .orderBy('timestamp', 'asc')
          .execute(),
        computeUntrackedBuckets(db, {
          petId,
          deviceClass: 'litterbox',
          range: { start: startDate, end: endDate },
          resolution: 'day',
          timezone,
        }),
      ]);

      return buildLitterboxTrendResult({
        visits: litterboxEvents.flatMap((event) => {
          const data = parseStoredEventData(event.data);
          if (data?.type !== 'litterbox_use') {
            fastify.log.warn(
              { eventId: event.id },
              'Skipping invalid litterbox event in trends',
            );
            return [];
          }
          return [
            {
              id: event.id,
              timestamp: event.timestamp,
              device_id: event.device_id,
              human_verified: event.human_verified,
              data,
            },
          ];
        }),
        startTime: startDate,
        endTime: endDate,
        timezone,
        includeDetails: detail,
        untrackedDayBuckets,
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

      const rangeStart = days < 9999 ? subDays(new Date(), days) : new Date(0);
      const rangeEnd = new Date();

      let query = db
        .selectFrom('event')
        .selectAll()
        .where('pet_id', '=', petId)
        .where('type', '=', 'weight_measurement')
        .orderBy('timestamp', 'asc');

      if (days < 9999) {
        query = query.where('timestamp', '>=', rangeStart);
      }

      const [weightEvents, untrackedDayBuckets, untrackedHourBuckets] =
        await Promise.all([
          query.execute(),
          computeUntrackedBuckets(db, {
            petId,
            deviceClass: 'litterbox',
            range: { start: rangeStart, end: rangeEnd },
            resolution: 'day',
            timezone,
          }),
          computeUntrackedBuckets(db, {
            petId,
            deviceClass: 'litterbox',
            range: { start: rangeStart, end: rangeEnd },
            resolution: 'hour',
            timezone,
          }),
        ]);

      const todayKey = formatInTimeZone(rangeEnd, timezone, 'yyyy-MM-dd');

      const points = weightEvents.flatMap((event) => {
        const data = parseStoredEventData(event.data);
        if (data?.type !== 'weight_measurement') return [];
        const date = formatInTimeZone(event.timestamp, timezone, 'yyyy-MM-dd');
        return [
          {
            date,
            weight: data.weight,
            timestamp: event.timestamp.toISOString(),
            tracked: isBucketTracked(date, untrackedDayBuckets),
          },
        ];
      });

      return {
        points,
        untrackedIntervals: bucketsToUntrackedIntervals(
          untrackedHourBuckets,
          'hour',
          timezone,
        ),
        untrackedDayIntervals: bucketsToUntrackedIntervals(
          untrackedDayBuckets,
          'day',
          timezone,
        ),
        rangeStart: rangeStart.toISOString(),
        rangeEnd: rangeEnd.toISOString(),
        todayTracked: isBucketTracked(todayKey, untrackedDayBuckets),
      };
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
        human_verified,
        eventType,
      } = request.query;

      let query = db.selectFrom('event').selectAll();
      let countQuery = db
        .selectFrom('event')
        .select(db.fn.count<number>('id').as('count'));

      if (!includeChildren) {
        query = query.where('parent_event_id', 'is', null);
        countQuery = countQuery.where('parent_event_id', 'is', null);
      }

      if (pet_id !== undefined) {
        query = query.where('pet_id', '=', pet_id);
        countQuery = countQuery.where('pet_id', '=', pet_id);
      } else {
        // A closed profile's history stays out of shared timelines; asking for
        // the pet by id still returns it. See `isProfileClosed`.
        const closedPetIds = await fetchClosedPetIds(db);
        if (closedPetIds.length > 0) {
          const openPetsOnly = (eb: ExpressionBuilder<Database, 'event'>) =>
            eb.or([
              eb('pet_id', 'is', null),
              eb('pet_id', 'not in', closedPetIds),
            ]);
          query = query.where(openPetsOnly);
          countQuery = countQuery.where(openPetsOnly);
        }
      }

      // `caused_by=unknown` is the review queue: everything nothing has decided.
      if (caused_by !== undefined) {
        query = query.where('caused_by', '=', caused_by);
        countQuery = countQuery.where('caused_by', '=', caused_by);
      }

      if (attributed_by !== undefined) {
        query = query.where('attributed_by', '=', attributed_by);
        countQuery = countQuery.where('attributed_by', '=', attributed_by);
      }

      if (device_id !== undefined) {
        query = query.where('device_id', '=', device_id);
        countQuery = countQuery.where('device_id', '=', device_id);
      }

      if (human_verified !== undefined) {
        query = query.where('human_verified', '=', human_verified);
        countQuery = countQuery.where('human_verified', '=', human_verified);
      }

      // Asking for a type gets that type; a plain list is of what happened.
      if (eventType !== undefined) {
        query = query.where('type', '=', eventType);
        countQuery = countQuery.where('type', '=', eventType);
      } else {
        query = query.where(withoutDeclarations);
        countQuery = countQuery.where(withoutDeclarations);
      }

      if (startTime !== undefined) {
        const start = new Date(startTime);
        query = query.where('timestamp', '>=', start);
        countQuery = countQuery.where('timestamp', '>=', start);
      }

      if (endTime !== undefined) {
        const end = new Date(endTime);
        query = query.where('timestamp', '<=', end);
        countQuery = countQuery.where('timestamp', '<=', end);
      }

      // Order by timestamp descending (newest first)
      query = query.orderBy('timestamp', 'desc');

      // Apply pagination
      query = query.limit(limit).offset(offset);

      const [events, countResult] = await Promise.all([
        query.execute(),
        countQuery.executeTakeFirst(),
      ]);

      const total = countResult?.count || 0;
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
        attributed_by,
        device_id,
        data,
        parent_event_id,
        timestamp: bodyTimestamp,
        timestamp_precision: bodyPrecision,
        human_verified: bodyHumanVerified,
        note,
        attachments = [],
      } = request.body;

      // Anything posted through the API is someone entering it by hand unless
      // they say otherwise — device paths write their own events directly.
      const attribution = attributionColumnsFromRequest({
        pet_id,
        caused_by,
        attributed_by,
        defaultSource: 'manual',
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
      const humanVerified =
        bodyHumanVerified ??
        (storedEventData.type === 'food_intake'
          ? true
          : storedEventData.type === 'pet_presence'
            ? storedEventData.context === 'manual'
            : false);

      // `pet_id` is required on POST, so the body always states a decision.
      const columns = attribution ?? attributionColumns('unknown', null, null);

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
          let row = await trx
            .insertInto('event')
            .values({
              parent_event_id: parent_event_id || null,
              ...columns,
              device_id,
              timestamp: eventTimestamp,
              recorded_at: new Date(),
              timestamp_precision: timestampPrecision,
              data: storedEventData,
              raw_data: null,
              human_verified: humanVerified,
              ...(note ? { note, note_updated_at: new Date() } : {}),
            })
            .returningAll()
            .executeTakeFirstOrThrow();

          if (row.data.type === 'food_intake') {
            const reconciled = await reconcileFoodIntakeDerived({
              db: trx,
              eventId: row.id,
              data: row.data,
              attribution: {
                pet_id: row.pet_id,
                caused_by: row.caused_by,
                attributed_by: row.attributed_by,
              },
              timestamp: row.timestamp,
              recomputeNutrients: true,
            });
            if (JSON.stringify(reconciled) !== JSON.stringify(row.data)) {
              row = await trx
                .updateTable('event')
                .set({ data: reconciled })
                .where('id', '=', row.id)
                .returningAll()
                .executeTakeFirstOrThrow();
            }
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
      const result = await computeLitterboxAnalysisData(db, {
        timestamp: eventRow.timestamp,
        raw_data: eventRow.raw_data,
        existing: existingData,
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

      const updated = await db
        .updateTable('event')
        .set({ data: result.data })
        .where('id', '=', eventId)
        .returningAll()
        .executeTakeFirstOrThrow();

      return requireSerializedEventRow(updated);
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
        ...body,
        defaultSource: 'manual',
      });
      if (attribution === 'invalid') {
        return reply.code(400).send({
          statusCode: 400,
          error: 'Bad Request',
          message: 'pet_id may only be set when caused_by is "pet"',
        });
      }

      // A note or verification flag leaves who and what alone, so only a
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
        human_verified,
        attributed_by,
        note,
        timestamp: patchTimestamp,
        timestamp_precision: patchPrecision,
      } = body;

      const timeUpdate = {
        ...(patchTimestamp !== undefined
          ? { timestamp: new Date(patchTimestamp) }
          : {}),
        ...(patchPrecision !== undefined
          ? { timestamp_precision: patchPrecision }
          : {}),
      };
      const touchesTime = Object.keys(timeUpdate).length > 0;
      if (touchesTime) {
        const type = (patchEventData ?? existing.data).type;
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

      // A note and its timestamp move together: an empty string is the same
      // intent as null (the owner cleared it), and a cleared note must not
      // leave a "You · 10:02 AM" line behind with nothing above it.
      const noteUpdate =
        note === undefined
          ? undefined
          : note
            ? { note, note_updated_at: new Date() }
            : { note: null, note_updated_at: null };

      // `attributed_by` on its own restates how we know something the body is
      // not otherwise changing, so it applies without a full re-decision.
      const attributionUpdate =
        attribution ??
        (attributed_by !== undefined ? { attributed_by } : undefined);

      // One transaction: a failed reconcile rolls the whole patch back rather
      // than durably landing new grams under old calories.
      const result = await db.transaction().execute(async (trx) => {
        let row = await trx
          .updateTable('event')
          .set({
            ...fkRepair,
            ...(human_verified !== undefined ? { human_verified } : {}),
            ...(attributionUpdate ?? {}),
            ...(patchEventData !== undefined
              ? { data: eventDataFromDto(patchEventData) }
              : {}),
            ...(noteUpdate ?? {}),
            ...timeUpdate,
          })
          .where('id', '=', eventId)
          .returningAll()
          .executeTakeFirstOrThrow();

        // Children were produced by the event, so they keep its time.
        if (touchesTime) {
          await trx
            .updateTable('event')
            .set({
              timestamp: row.timestamp,
              timestamp_precision: row.timestamp_precision,
            })
            .where('parent_event_id', '=', eventId)
            .execute();
        }

        // Reconcile off the row's *final* state — but only when the patch
        // touched the grams, the food link or the attribution. A note or a
        // verify says nothing about nutrition, and re-deriving on it would
        // let a later food-catalog edit silently rewrite historical meals.
        const touchesDerived =
          patchEventData !== undefined ||
          attributionUpdate !== undefined ||
          fkRepair.pet_id !== undefined;
        if (row.data.type === 'food_intake' && touchesDerived) {
          const previousData = parseStoredEventData(existing.data);
          const reconciled = await reconcileFoodIntakeDerived({
            db: trx,
            eventId,
            data: row.data,
            attribution: {
              pet_id: row.pet_id,
              caused_by: row.caused_by,
              attributed_by: row.attributed_by,
            },
            timestamp: row.timestamp,
            recomputeNutrients: patchEventData !== undefined,
            previousAmount:
              previousData?.type === 'food_intake'
                ? previousData.amount
                : undefined,
          });
          if (JSON.stringify(reconciled) !== JSON.stringify(row.data)) {
            row = await trx
              .updateTable('event')
              .set({ data: reconciled })
              .where('id', '=', eventId)
              .returningAll()
              .executeTakeFirstOrThrow();
          }
        }

        return row;
      });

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
    async (request) => {
      const { eventId } = request.params;

      const target = await db
        .selectFrom('event')
        .select(['pet_id', 'data'])
        .where('id', '=', eventId)
        .executeTakeFirst();
      if (target) {
        await assertPresenceWriteAllowed(db, {
          incoming: null,
          existing: { petId: target.pet_id, data: target.data },
        });
      }

      // The children go by cascade, so their media are released first.
      const filesToUnlink = await db.transaction().execute(async (trx) => {
        const eventIds = await eventAndDescendantIds(trx, eventId);
        const files = await releaseEventMedia(trx, { eventIds });
        await trx
          .deleteFrom('event')
          .where('id', '=', eventId)
          .executeTakeFirstOrThrow();
        return files;
      });

      await Promise.all(
        filesToUnlink.map((filePath) =>
          mediaManager.unlinkPersistedFile(filePath),
        ),
      );

      return { success: true };
    },
  );
};

export default eventRoutes;
