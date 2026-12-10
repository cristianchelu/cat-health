import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import type { FastifyInstance } from 'fastify';
import sharp from 'sharp';

import type {
  PostDeviceTestIdentifyResponseDTO,
  ProviderAccountDTO,
} from 'shared';
import { EventBus } from '../../src/services/devices/EventBus.ts';
import type { IntegrationManager } from '../../src/services/devices/IntegrationManager.ts';
import { RecognitionService } from '../../src/services/recognition/RecognitionService.ts';
import {
  insertDevice,
  insertDeviceRecognition,
  insertLitterboxEvent,
  insertPet,
  insertProviderAccount,
} from '../helpers/fixtures.ts';
import { createTestIntegrationManager } from '../helpers/integrationManager.ts';
import {
  createTestApp,
  createTestDb,
  destroyTestDb,
  type TestDbContext,
} from '../helpers/testDb.ts';

const BASE_URL = 'http://inference.test/v1';

interface SentRequest {
  url: string;
  init: RequestInit | undefined;
}

function completion(content: string): Response {
  return new Response(JSON.stringify({ choices: [{ message: { content } }] }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

/** Stands in for the provider; every request it receives is kept in `sent`. */
function answerWith(
  respond: () => Response | Promise<Response>,
): SentRequest[] {
  const sent: SentRequest[] = [];
  mock.method(
    globalThis,
    'fetch',
    async (input: RequestInfo | URL, init?: RequestInit) => {
      sent.push({ url: String(input), init });
      return respond();
    },
  );
  return sent;
}

function headerOf(init: RequestInit | undefined, name: string): string | null {
  return new Headers(init?.headers).get(name);
}

interface CompletionRequest {
  model: unknown;
  messages: unknown;
}

function bodyOf(init: RequestInit | undefined): CompletionRequest {
  if (typeof init?.body !== 'string') {
    throw new Error('The request had no JSON body');
  }
  const body: CompletionRequest = JSON.parse(init.body);
  return body;
}

describe('inference recognition over HTTP', () => {
  let ctx: TestDbContext;
  let app: FastifyInstance;
  let integrationManager: IntegrationManager;
  let recognition: RecognitionService;
  let accountId: number;
  let deviceId: number;
  let petId: number;
  let frameId: number;
  const previousMediaPath = process.env.MEDIA_PATH;

  beforeEach(async () => {
    ctx = await createTestDb();
    const mediaRoot = join(ctx.tmpDir, 'media');
    await mkdir(mediaRoot, { recursive: true });
    process.env.MEDIA_PATH = mediaRoot;

    const jpeg = await sharp({
      create: { width: 32, height: 32, channels: 3, background: '#808080' },
    })
      .jpeg()
      .toBuffer();
    await writeFile(join(mediaRoot, 'frame.jpg'), jpeg);
    const insertMedia = async () =>
      (
        await ctx.db
          .insertInto('media')
          .values({
            file_path: 'frame.jpg',
            mime_type: 'image/jpeg',
            file_size: jpeg.length,
            metadata: {},
            created_at: 0,
          })
          .returning('id')
          .executeTakeFirstOrThrow()
      ).id;
    const referenceId = await insertMedia();
    frameId = await insertMedia();
    petId = (await insertPet(ctx.db, { name: 'Mochi' })).id;

    const account = await insertProviderAccount(ctx.db, {
      provider: 'inference',
      name: 'Vision',
      config: { api_key: 'sk-test', base_url: BASE_URL },
    });
    accountId = account.id;
    const cameras = await insertProviderAccount(ctx.db, {
      provider: 'camera',
      name: 'Cameras',
    });
    deviceId = (
      await insertDevice(ctx.db, {
        provider_account_id: cameras.id,
        name: 'Hall cam',
        type: 'camera',
        external_id: 'hall',
        config: { snapshotUrl: 'http://192.0.2.10/snap.jpg' },
      })
    ).id;
    await insertDeviceRecognition(ctx.db, deviceId, accountId, {
      model: 'vendor/vision',
      reference_images: { [String(petId)]: [referenceId] },
    });

    integrationManager = createTestIntegrationManager(ctx.db);
    await integrationManager.initializeAccount(accountId);
    recognition = new RecognitionService(ctx.db, new EventBus());
    app = await createTestApp(ctx, {
      integrationManager,
      recognitionService: recognition,
    });
  });

  afterEach(async () => {
    mock.restoreAll();
    process.env.MEDIA_PATH = previousMediaPath;
    await app.close();
    await destroyTestDb(ctx);
  });

  const testIdentify = () =>
    app.inject({
      method: 'POST',
      url: `/api/devices/${deviceId}/test-identify`,
      payload: { media_id: frameId },
    });

  it('names the pet the model recognises', async () => {
    answerWith(() => completion('Mochi'));

    const res = await testIdentify();

    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.json<PostDeviceTestIdentifyResponseDTO>(), {
      pet_id: petId,
      pet_name: 'Mochi',
      caused_by: 'pet',
      raw_response: 'Mochi',
    });
  });

  it('asks the account endpoint under its key, with the configured model', async () => {
    const sent = answerWith(() => completion('Mochi'));

    await testIdentify();

    assert.equal(sent.length, 1);
    assert.equal(sent[0].url, `${BASE_URL}/chat/completions`);
    assert.equal(sent[0].init?.method, 'POST');
    assert.equal(headerOf(sent[0].init, 'authorization'), 'Bearer sk-test');
    assert.equal(bodyOf(sent[0].init).model, 'vendor/vision');
  });

  it('sends the reference photo and the frame as images', async () => {
    const sent = answerWith(() => completion('Mochi'));

    await testIdentify();

    const images = JSON.stringify(bodyOf(sent[0].init).messages).match(
      /"type":"image_url"/g,
    );
    assert.equal(images?.length, 2);
  });

  it('asks under a deadline', async () => {
    const sent = answerWith(() => completion('Mochi'));

    await testIdentify();

    assert.ok(sent[0].init?.signal instanceof AbortSignal);
  });

  it('reads an answer naming nobody as unknown', async () => {
    answerWith(() => completion('I cannot tell'));

    const res = await testIdentify();

    assert.equal(res.statusCode, 200);
    assert.equal(
      res.json<PostDeviceTestIdentifyResponseDTO>().caused_by,
      'unknown',
    );
  });

  it('answers 502 for a reply larger than any verdict', async () => {
    answerWith(() => new Response(' '.repeat(1_000_001), { status: 200 }));

    const res = await testIdentify();

    assert.equal(res.statusCode, 502);
  });

  it('fails the manual test when the provider refuses the key', async () => {
    answerWith(() => new Response('invalid api key', { status: 401 }));

    const res = await testIdentify();

    assert.ok(res.statusCode >= 400);
    assert.match(res.json<{ message: string }>().message, /401/);
  });

  it(
    'answers 502 when the provider refuses the request',
    {
      todo: 'a non-2xx from the inference provider surfaces as a 500, not a 502',
    },
    async () => {
      answerWith(() => new Response('upstream down', { status: 503 }));

      const res = await testIdentify();

      assert.equal(res.statusCode, 502);
    },
  );

  it(
    'answers 502 for a 200 that carries no choices',
    { todo: 'a reply without `choices` crashes on choices[0] and answers 500' },
    async () => {
      answerWith(
        () =>
          new Response(JSON.stringify({ error: 'overloaded' }), {
            status: 200,
          }),
      );

      const res = await testIdentify();

      assert.equal(res.statusCode, 502);
    },
  );

  it(
    'answers 502 when the provider cannot be reached',
    {
      todo: 'a network failure or timeout from the inference provider answers 500',
    },
    async () => {
      answerWith(() => {
        throw new DOMException('The operation timed out.', 'TimeoutError');
      });

      const res = await testIdentify();

      assert.equal(res.statusCode, 502);
    },
  );

  it('leaves an event unattributed when the provider fails', async () => {
    answerWith(() => new Response('upstream down', { status: 503 }));
    const event = await insertLitterboxEvent(ctx.db, {
      device_id: deviceId,
      pet_id: null,
    });
    await ctx.db
      .insertInto('media_link')
      .values({
        media_id: frameId,
        entity_type: 'event',
        entity_id: String(event.id),
        relation: 'snapshot',
        created_at: 0,
      })
      .execute();

    await assert.rejects(
      recognition.handleMediaReady({
        deviceId,
        eventId: event.id,
        type: 'litterbox_use',
        timestamp: new Date(),
        mediaReady: true,
      }),
    );

    const row = await ctx.db
      .selectFrom('event')
      .select(['pet_id', 'caused_by'])
      .where('id', '=', event.id)
      .executeTakeFirstOrThrow();
    assert.deepEqual(row, { pet_id: null, caused_by: 'unknown' });
  });

  it('keeps the account healthy through a passing call', async () => {
    answerWith(() => completion('Mochi'));
    await testIdentify();

    const res = await app.inject({
      method: 'GET',
      url: `/api/devices/accounts/${accountId}`,
    });

    assert.equal(res.json<ProviderAccountDTO>().health?.state, 'ok');
  });

  it(
    'marks the account failed once the provider refuses its key',
    { todo: 'a 401 from the inference provider never reaches account health' },
    async () => {
      answerWith(() => new Response('invalid api key', { status: 401 }));
      await testIdentify();

      const res = await app.inject({
        method: 'GET',
        url: `/api/devices/accounts/${accountId}`,
      });

      assert.equal(res.json<ProviderAccountDTO>().health?.state, 'failed');
    },
  );
});
