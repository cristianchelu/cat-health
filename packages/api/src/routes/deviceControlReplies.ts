import type { FastifyReply } from 'fastify';

import type { ControlResult } from '../services/devices/control/DeviceControl.ts';
import type { LiveControllerFailure } from '../services/devices/types.ts';

/**
 * One answer for every route that needs a working controller, so a device the
 * user switched off never reads as a misconfiguration.
 */
export function sendControllerFailure(
  reply: FastifyReply,
  deviceId: number,
  reason: LiveControllerFailure,
) {
  if (reason === 'disabled') {
    return reply.code(400).send({
      statusCode: 400,
      error: 'Bad Request',
      message: `Device ${deviceId} is disabled`,
    });
  }

  return reply.code(404).send({
    statusCode: 404,
    error: 'Not Found',
    message:
      reason === 'missing'
        ? `Device ${deviceId} not found`
        : `Device ${deviceId} has no controller available`,
  });
}

/** Why `DeviceControl` refused a write, as HTTP. */
export function sendControlFailure(
  reply: FastifyReply,
  deviceId: number,
  failure: Exclude<ControlResult<unknown>, { ok: true }>,
) {
  switch (failure.reason) {
    case 'offline':
      return reply.code(503).send({
        statusCode: 503,
        error: 'Service Unavailable',
        message: `Device ${deviceId} is offline`,
      });
    case 'unanswered':
      return reply.code(503).send({
        statusCode: 503,
        error: 'Service Unavailable',
        message: `Device ${deviceId} did not answer`,
      });
    case 'unknown_key':
      return reply.code(404).send({
        statusCode: 404,
        error: 'Not Found',
        message: failure.message,
      });
    case 'invalid':
      return reply.code(400).send({
        statusCode: 400,
        error: 'Bad Request',
        message: failure.message,
      });
    default:
      return sendControllerFailure(reply, deviceId, failure.reason);
  }
}
