import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { ATTACHMENT_MAX_BYTES, PostUploadResponseSchema } from 'shared';

import { stageUpload } from '../services/media/stagedUploads.ts';
import {
  Http400BadRequestSchema,
  Http413PayloadTooLargeSchema,
  Http415UnsupportedMediaTypeSchema,
} from './httpErrorSchemas.ts';

const uploadRoutes: FastifyPluginAsyncTypebox = async (fastify) => {
  /** Holds one file for an event's attachments until the event is saved. */
  fastify.post(
    '/',
    {
      schema: {
        response: {
          '200': PostUploadResponseSchema,
          '400': Http400BadRequestSchema,
          '413': Http413PayloadTooLargeSchema,
          '415': Http415UnsupportedMediaTypeSchema,
        },
      },
    },
    async (request, reply) => {
      if (!request.isMultipart()) {
        return reply.code(400).send({
          statusCode: 400,
          error: 'Bad Request',
          message: 'Expected multipart/form-data',
        });
      }
      const file = await request.file({
        limits: { fileSize: ATTACHMENT_MAX_BYTES },
      });
      if (!file) {
        return reply.code(400).send({
          statusCode: 400,
          error: 'Bad Request',
          message: 'Missing file',
        });
      }

      // `toBuffer` is where the size limit throws its 413.
      const staged = await stageUpload(await file.toBuffer(), file.mimetype);
      return {
        upload_id: staged.id,
        mime_type: staged.mimeType,
        file_size: staged.fileSize,
        width: staged.width,
        height: staged.height,
      };
    },
  );
};

export default uploadRoutes;
