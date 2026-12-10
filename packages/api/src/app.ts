import path from 'node:path';
import fs from 'node:fs/promises';

import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import {
  type Static,
  type TypeBoxTypeProvider,
} from '@fastify/type-provider-typebox';
import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import type { Kysely } from 'kysely';

import type { Database } from './database/index.ts';
import { getMediaPath } from './mediaPaths.ts';
import petRoutes from './routes/pets.ts';
import dietaryNeedsRoutes from './routes/dietaryNeeds.ts';
import eventRoutes from './routes/events.ts';
import deviceRoutes from './routes/devices.ts';
import foodRoutes from './routes/foods.ts';
import settingsRoutes from './routes/settings.ts';
import uploadRoutes from './routes/uploads.ts';
import { Http403ForbiddenSchema } from './routes/httpErrorSchemas.ts';
import type {
  EventBus,
  RecordChangedEvent,
} from './services/devices/EventBus.ts';
import type { DeviceIntegrationContext } from './services/devices/types.ts';
import type { RecognitionService } from './services/recognition/RecognitionService.ts';
import type { CameraPreviewService } from './services/devices/cameraPreview/CameraPreviewService.ts';
import type { DeviceControl } from './services/devices/control/DeviceControl.ts';

declare module 'fastify' {
  interface FastifyInstance {
    db: Kysely<Database>;
    integrationManager: DeviceIntegrationContext;
    recognitionService: RecognitionService;
    cameraPreview: CameraPreviewService;
    deviceControl: DeviceControl;
  }
}

export interface BuildAppOptions {
  db: Kysely<Database>;
  integrationManager?: DeviceIntegrationContext;
  recognitionService?: RecognitionService;
  cameraPreview?: CameraPreviewService;
  deviceControl?: DeviceControl;
  /** Told about every successful write, as `record.changed`. */
  eventBus?: EventBus;
  logger?: boolean;
}

const READ_METHODS: ReadonlySet<string> = new Set(['GET', 'HEAD', 'OPTIONS']);

function getCorsAllowedOrigins(): Set<string> {
  const raw = process.env.CORS_ALLOWED_ORIGINS;
  if (!raw?.trim()) return new Set();
  const set = new Set<string>();
  for (const part of raw.split(',')) {
    const origin = part.trim();
    if (origin) set.add(origin);
  }
  return set;
}

const DEV_UI_ORIGINS = [
  /^http:\/\/localhost:5173$/,
  /^http:\/\/127\.0\.0\.1:5173$/,
  /^http:\/\/\d+\.\d+\.\d+\.\d+:5173$/,
  /^http:\/\/\[[\da-f:]+\]:5173$/i,
];

/** Whether a page on `origin` may call the API; CORS and the cross-site write guard both ask this. */
function isAllowedOrigin(origin: string, allowed: Set<string>): boolean {
  if (allowed.has(origin)) return true;
  if (process.env.NODE_ENV === 'production') return false;
  return DEV_UI_ORIGINS.some((pattern) => pattern.test(origin));
}

const CROSS_SITE_WRITE_REFUSED: Static<typeof Http403ForbiddenSchema> = {
  statusCode: 403,
  error: 'Forbidden',
  message: 'Writes from a page on another site are refused',
};

/**
 * A request the browser says another site's page started, from an origin CORS
 * does not allow. CORS alone does not stop a write: a form post or a no-cors
 * fetch goes out without a preflight. Clients that are not browsers send no
 * `Sec-Fetch-Site` and pass.
 */
function isCrossSiteBrowserRequest(
  headers: FastifyRequest['headers'],
  allowed: Set<string>,
): boolean {
  if (headers['sec-fetch-site'] !== 'cross-site') return false;
  const origin = headers.origin;
  return !origin || !isAllowedOrigin(origin, allowed);
}

export async function buildApp({
  db,
  integrationManager,
  recognitionService,
  cameraPreview,
  deviceControl,
  eventBus,
  logger = true,
}: BuildAppOptions) {
  const fastify = Fastify({
    logger,
    trustProxy: true,
  }).withTypeProvider<TypeBoxTypeProvider>();

  fastify.decorate('db', db);
  if (integrationManager) {
    fastify.decorate('integrationManager', integrationManager);
  }
  if (recognitionService) {
    fastify.decorate('recognitionService', recognitionService);
  }
  if (cameraPreview) {
    fastify.decorate('cameraPreview', cameraPreview);
  }
  if (deviceControl) {
    fastify.decorate('deviceControl', deviceControl);
  }
  if (eventBus) {
    // One hook and not an emit per handler: a route added later is covered
    // without knowing that anything listens.
    fastify.addHook('onResponse', async (request, reply) => {
      if (READ_METHODS.has(request.method) || reply.statusCode >= 400) return;
      const event: RecordChangedEvent = { timestamp: new Date() };
      eventBus.publish('record.changed', event);
    });
  }

  const corsAllowedOrigins = getCorsAllowedOrigins();

  fastify.addHook('onRequest', (req, _reply, done) => {
    const ingressPath = req.headers['x-ingress-path'];
    if (
      typeof ingressPath === 'string' &&
      ingressPath !== '/' &&
      req.url?.startsWith(ingressPath)
    ) {
      req.raw.url = req.url.slice(ingressPath.length) || '/';
    }
    done();
  });

  fastify.addHook('onRequest', (req, reply, done) => {
    if (
      READ_METHODS.has(req.method) ||
      !isCrossSiteBrowserRequest(req.headers, corsAllowedOrigins)
    ) {
      return done();
    }
    reply.code(403).send(CROSS_SITE_WRITE_REFUSED);
  });

  await fastify.register(cors, {
    origin: (origin, callback) => {
      callback(null, !origin || isAllowedOrigin(origin, corsAllowedOrigins));
    },
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  });

  await fastify.register(multipart, {
    limits: {
      files: 1,
    },
  });

  await fastify.register(fastifyStatic, {
    root: getMediaPath(),
    prefix: '/api/media/',
    // People's uploads are served from here, so a file is only ever what its
    // stored type says.
    setHeaders(reply) {
      reply.setHeader('X-Content-Type-Options', 'nosniff');
    },
  });

  fastify.get('/api/healthcheck', async (_request, reply) => {
    return reply.send({ status: 'ok' });
  });

  await fastify.register(petRoutes, { prefix: '/api/pets' });
  await fastify.register(dietaryNeedsRoutes, { prefix: '/api/pets' });
  await fastify.register(eventRoutes, { prefix: '/api/events' });
  await fastify.register(deviceRoutes, { prefix: '/api/devices' });
  await fastify.register(foodRoutes, { prefix: '/api/foods' });
  await fastify.register(settingsRoutes, { prefix: '/api/settings' });
  await fastify.register(uploadRoutes, { prefix: '/api/uploads' });

  return fastify;
}

export function ensureSlashEnd(s: string) {
  return s.endsWith('/') ? s : s + '/';
}

const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '"': '&quot;',
  '<': '&lt;',
  '>': '&gt;',
};

/**
 * `baseHref` comes from a request header, so it is escaped once for the
 * attribute and once as a script string that cannot close its `<script>`.
 */
export function injectBase(html: string, baseHref: string) {
  const href = ensureSlashEnd(baseHref);
  const attribute = href.replace(/[&"<>]/g, (char) => HTML_ESCAPES[char]);
  const script = JSON.stringify(href).replace(/</g, '\\u003c');
  return html.replace(
    '<base href="/" />',
    `<base href="${attribute}"><script>window.baseUrl = ${script};</script>`,
  );
}

/** The path a reverse proxy mounts the app under, from the header it sets. */
function ingressPrefix(headers: FastifyRequest['headers']): string | undefined {
  const first = (name: string) => {
    const value = headers[name];
    return typeof value === 'string' ? value : undefined;
  };
  return first('x-ingress-path') || first('x-forwarded-prefix');
}

export async function registerProductionSpa(fastify: FastifyInstance) {
  const spaDistDir = path.resolve(import.meta.dirname, '../../ui/dist');
  const indexHtmlPath = path.join(spaDistDir, 'index.html');
  const indexHtmlRaw = await fs.readFile(indexHtmlPath, 'utf8');

  fastify.get('/', async (request, reply) => {
    const ingress = ingressPrefix(request.headers);

    if (ingress && ingress !== '/') {
      const html = injectBase(indexHtmlRaw, ingress);
      return reply.type('text/html; charset=utf-8').send(html);
    }

    return reply.sendFile('index.html', spaDistDir);
  });

  await fastify.register(fastifyStatic, {
    root: spaDistDir,
    prefix: '/',
    decorateReply: false,
    setHeaders(reply, filePath) {
      if (filePath.endsWith('/sw.js')) {
        reply.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      }
    },
  });

  fastify.setNotFoundHandler((request, reply) => {
    const url = request.raw.url || '';
    const isSpaRoute = request.raw.method === 'GET' && !url.startsWith('/api');

    if (!isSpaRoute) {
      return reply.status(404).send({ error: 'Not Found' });
    }

    const ingress = ingressPrefix(request.headers);

    if (ingress && ingress !== '/') {
      const html = injectBase(indexHtmlRaw, ingress);
      return reply.type('text/html; charset=utf-8').send(html);
    }

    return reply.sendFile('index.html', spaDistDir);
  });
}
