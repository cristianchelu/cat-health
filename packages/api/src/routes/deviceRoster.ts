import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import {
  GetDeviceParamsSchema,
  GetDeviceRosterResponseSchema,
  PutDevicePetLinksBodySchema,
  PutDevicePetLinksResponseSchema,
  ReconcileDeviceRosterResponseSchema,
} from 'shared';

import {
  loadLinkedDevice,
  replaceDeviceLinks,
} from '../services/roster/rosterLinks.ts';
import {
  sendControlFailure,
  sendControllerFailure,
} from './deviceControlReplies.ts';
import {
  Http400BadRequestSchema,
  Http404NotFoundSchema,
  Http409ConflictSchema,
  Http503ServiceUnavailableSchema,
} from './httpErrorSchemas.ts';
import { reconcileToDto, rosterToDto } from './mappers/roster.ts';

const rosterFailures = {
  '400': Http400BadRequestSchema,
  '404': Http404NotFoundSchema,
  '503': Http503ServiceUnavailableSchema,
};

/**
 * A device's pet roster, under `/api/devices/:id`: what it should hold about
 * each linked pet, what it holds, and a way to bring the two in step.
 */
export const deviceRosterRoutes: FastifyPluginAsyncTypebox = async (
  fastify,
) => {
  const { db } = fastify;

  fastify.get(
    '/:id/roster',
    {
      schema: {
        params: GetDeviceParamsSchema,
        response: { '200': GetDeviceRosterResponseSchema, ...rosterFailures },
      },
    },
    async (request, reply) => {
      const { id } = request.params;
      if (!fastify.hasDecorator('rosterReconciler')) {
        return sendControllerFailure(reply, id, 'unavailable');
      }
      const result = await fastify.rosterReconciler.plan(id);
      if (!result.ok) return sendControlFailure(reply, id, result);
      return rosterToDto(result.value);
    },
  );

  fastify.post(
    '/:id/roster/reconcile',
    {
      schema: {
        params: GetDeviceParamsSchema,
        response: {
          '200': ReconcileDeviceRosterResponseSchema,
          ...rosterFailures,
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params;
      if (!fastify.hasDecorator('rosterReconciler')) {
        return sendControllerFailure(reply, id, 'unavailable');
      }
      const result = await fastify.rosterReconciler.reconcile(id);
      if (!result.ok) return sendControlFailure(reply, id, result);
      return reconcileToDto(result.value);
    },
  );

  fastify.put(
    '/:id/pet-links',
    {
      schema: {
        params: GetDeviceParamsSchema,
        body: PutDevicePetLinksBodySchema,
        response: {
          '200': PutDevicePetLinksResponseSchema,
          '400': Http400BadRequestSchema,
          '404': Http404NotFoundSchema,
          '409': Http409ConflictSchema,
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params;
      const providers = fastify.hasDecorator('integrationManager')
        ? fastify.integrationManager.getProviders()
        : [];
      const device = await loadLinkedDevice(db, providers, id);
      if (!device) return sendControllerFailure(reply, id, 'missing');
      await replaceDeviceLinks(db, device, request.body);
      return request.body;
    },
  );
};
