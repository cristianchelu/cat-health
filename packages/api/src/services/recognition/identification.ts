import fs from 'fs/promises';
import path from 'path';
import sharp from 'sharp';
import { getMediaPath } from '../../mediaPaths.ts';
import { readBodyWithin } from '../../helpers/boundedFetch.ts';
import type { HistoryResult } from '../../database/types/EventHistoryTable.ts';
import { isResolvedCause } from '../../domain/eventAttribution.ts';
import { recordAnswer } from '../history/changeEvent.ts';
import { insertLines } from '../history/eventHistory.ts';
import type { Kysely } from 'kysely';
import type { Database } from '../../database/index.ts';
import {
  DEFAULT_RECOGNIZER_MODEL,
  LOOKUP_FAILURE,
  NON_PET_CAUSES,
} from 'shared';
import { attributionCandidatesAt } from '../events/petPresence.ts';
import type {
  DeviceRecognitionConfigDTO,
  InferenceAccountConfig,
  EventCauseDTO,
} from 'shared';

const RESIZE_SIZE = 256;
/** A vision model with several reference images can take this long to answer. */
const INFERENCE_TIMEOUT_MS = 90_000;
/** A verdict asks for 50 tokens; an answer past this is not one. */
const INFERENCE_MAX_BYTES = 1_000_000;

/**
 * The non-pet causes a snapshot can show. A device acting on its own leaves
 * nothing in frame, and offering the word would invite the model to name the
 * bowl or fountain it can always see.
 */
export const VISIBLE_CAUSES = NON_PET_CAUSES.filter((c) => c !== 'device');

/**
 * The instruction that decides a verdict, kept out of `prompt_template` on
 * purpose: that field is per-device user config, so putting it here is what
 * reaches devices configured before a cause existed.
 *
 * A cause must be *visible*. An earlier wording said "if no pet is in the
 * image, reply with whichever of these caused it", which forced a pick from the
 * list whenever no cat was in frame — and a snapshot fires on the sensor, so the
 * animal has often already left. Measured against real captures, that reliably
 * turned an empty frame containing only the water fountain into `robot_vacuum`:
 * a white cylinder on the floor reads as one. Ordinary drinks would have been
 * attributed to the vacuum and dropped from the pet's intake, which is the exact
 * corruption the cause vocabulary exists to prevent.
 */
export const RECOGNIZER_SYSTEM_MESSAGE =
  'You are a pet identification assistant. Respond with ONLY one word. ' +
  'Reply with the pet name from the options provided if you recognise the animal. ' +
  'If you can clearly SEE what caused this instead of a pet, reply with one of: ' +
  `${VISIBLE_CAUSES.join(', ')}. ` +
  'Otherwise reply "unknown" — including when the scene is empty, when it shows ' +
  'only furniture or equipment such as a bowl, fountain or litter tray, or when ' +
  'an animal is present but you cannot say which pet it is. Do not guess.';

/**
 * The pets this camera is asked about.
 *
 * Two ways to be left out, and they mean different things. The switch being off
 * says this camera never sees that pet — a cat who ignores the hallway fountain,
 * an indoor-only pet on a garden camera. Having no reference photos says we have
 * nothing to show the model, so there is nothing to compare against.
 *
 * Both matter beyond tidiness: every extra name is another way for the model to
 * hedge. On real captures, one cat who never uses the fountain took recognition
 * of the cat who does from 39/39 to 12/39 — not by claiming the wrong cat, but
 * by turning a certain answer into a coin flip the model declined to call.
 */
export function watchedPets<T extends { id: number }>(
  pets: T[],
  config: Pick<DeviceRecognitionConfigDTO, 'reference_images' | 'ignored_pets'>,
): Array<{ pet: T; mediaIds: number[] }> {
  const ignored = new Set(config.ignored_pets ?? []);
  const watched: Array<{ pet: T; mediaIds: number[] }> = [];

  for (const pet of pets) {
    if (ignored.has(pet.id)) continue;
    const mediaIds = config.reference_images[pet.id.toString()] ?? [];
    if (mediaIds.length === 0) continue;
    watched.push({ pet, mediaIds });
  }

  return watched;
}

/** Punctuation and casing vary between models; compare on a flattened form. */
function normalizeVerdict(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

export interface PetIdentificationResult {
  pet_id: number | null;
  caused_by: EventCauseDTO;
  /** The pet's name, or the cause token — display fallback only. */
  pet_name: string;
  raw_response: string;
  /** Why the model was never asked; absent when it answered, if only `unknown`. */
  not_asked?: 'missing_photo' | 'no_references';
}

/**
 * Every path where nothing was recognised. `unknown` is the honest answer:
 * failing to see a cat is not evidence that no cat was there.
 */
function unidentified(
  rawResponse: string,
  notAsked?: PetIdentificationResult['not_asked'],
): PetIdentificationResult {
  return {
    pet_id: null,
    caused_by: 'unknown',
    pet_name: 'unknown',
    raw_response: rawResponse,
    ...(notAsked ? { not_asked: notAsked } : {}),
  };
}

/** The inference provider turned a request down. */
class InferenceRefused extends Error {
  readonly httpStatus: number;

  constructor(httpStatus: number, body: string) {
    super(`OpenRouter API error: ${httpStatus} ${body}`);
    this.name = 'InferenceRefused';
    this.httpStatus = httpStatus;
  }
}

/** The most of a model's reply or an error's text a history line keeps. */
const REPLY_MAX_LENGTH = 200;

function failureReason(error: unknown): string {
  if (error instanceof InferenceRefused) return `HTTP ${error.httpStatus}`;
  if (!(error instanceof Error)) return 'unknown error';
  if (error.name === 'TimeoutError') return LOOKUP_FAILURE.timeout;
  if ('code' in error && error.code === 'ENOENT')
    return LOOKUP_FAILURE.missingPhoto;
  return error.message.slice(0, REPLY_MAX_LENGTH);
}

/** Keeps that a lookup was tried and got no answer, which changes nothing on the event. */
export async function recordFailedIdentification(
  db: Kysely<Database>,
  eventId: number,
  error: unknown,
  model: string,
): Promise<void> {
  await insertLines(db, eventId, [
    {
      source: 'recognizer',
      analyzer: model,
      action: 'failed',
      result: { reason: failureReason(error) },
    },
  ]);
}

/**
 * The model's free-text answer → a verdict.
 *
 * Cause tokens are tested first, and against the whole normalised answer, while
 * the pet match below is a substring test. Order matters: a pet called "Human"
 * or "Roomba" would otherwise match inside a cause token and claim a positive
 * identification. Whole-answer matching is also what keeps "a human is holding
 * the cat" from being read as the `human` cause.
 *
 * `candidates` is the pets the model was offered, not every pet on record — a
 * name outside that set is a name it was never given, so there is nothing to
 * resolve it against and the answer falls through to `unknown`.
 */
export function resolveIdentification(
  rawResponse: string,
  candidates: Array<{ id: number; name: string }>,
): PetIdentificationResult {
  const normalized = normalizeVerdict(rawResponse);
  const cause = VISIBLE_CAUSES.find((c) => c === normalized);
  if (cause) {
    return {
      pet_id: null,
      caused_by: cause,
      pet_name: cause,
      raw_response: rawResponse,
    };
  }

  const responseLower = rawResponse.toLowerCase();
  for (const pet of candidates) {
    if (responseLower.includes(pet.name.toLowerCase())) {
      return {
        pet_id: pet.id,
        caused_by: 'pet',
        pet_name: pet.name,
        raw_response: rawResponse,
      };
    }
  }

  return unidentified(rawResponse);
}

/**
 * Stores what the recognizer saw and settles the event anew with it. A model
 * that looked and could not tell has answered too, in its own words; one that
 * was never asked has not.
 */
export async function recordIdentification(
  db: Kysely<Database>,
  eventId: number,
  result: PetIdentificationResult,
  model: string,
): Promise<'applied' | 'already_attributed' | 'unresolved'> {
  if (result.not_asked === 'no_references') return 'unresolved';
  if (result.not_asked === 'missing_photo') {
    await recordFailedIdentification(
      db,
      eventId,
      new Error(LOOKUP_FAILURE.missingPhoto),
      model,
    );
    return 'unresolved';
  }

  const recorded = await recordAnswer(db, eventId, {
    source: 'recognizer',
    analyzer: model,
    result: historyResult(result),
  });
  if (!isResolvedCause(result.caused_by)) return 'unresolved';
  if (!recorded || !isResolvedCause(recorded.after.who.caused_by)) {
    return 'unresolved';
  }
  return isResolvedCause(recorded.before.who.caused_by)
    ? 'already_attributed'
    : 'applied';
}

function historyResult({
  pet_id,
  caused_by,
  raw_response,
}: PetIdentificationResult): HistoryResult {
  if (pet_id !== null) return { candidates: [pet_id] };
  const cause = NON_PET_CAUSES.find((candidate) => candidate === caused_by);
  if (cause) return { candidates: [], caused_by: cause };
  return { candidates: [], reply: raw_response.slice(0, REPLY_MAX_LENGTH) };
}

/**
 * The user text sent with every frame: scene context first, when there is any,
 * then the candidate list.
 *
 * The list is appended here rather than interpolated into the template. An
 * earlier design had the template carry a `{{reference_images}}` placeholder,
 * which made part of the output contract the user's to break — delete the token
 * and the model is never told who it may answer with. The template now supplies
 * scene description and nothing else, and may be empty.
 */
export function buildRecognitionPrompt(
  sceneContext: string,
  candidates: Array<{ petName: string; imageCount: number }>,
): string {
  const candidateList =
    'Pets that may appear here:\n' +
    candidates
      .map(({ petName, imageCount }) => {
        return `${petName}: ${imageCount} reference photo(s)`;
      })
      .join('\n');

  const scene = sceneContext.trim();
  return scene ? `${scene}\n\n${candidateList}` : candidateList;
}

async function resizeImageToBase64(buffer: Buffer): Promise<string> {
  const resized = await sharp(buffer)
    .resize(RESIZE_SIZE, RESIZE_SIZE, { fit: 'cover' })
    .jpeg({ quality: 85 })
    .toBuffer();
  return `data:image/jpeg;base64,${resized.toString('base64')}`;
}

/**
 * Asks the account's inference provider what caused one image.
 *
 * A pure call against config: it reads media and pets, talks to the provider,
 * and returns a verdict. Writing that verdict onto an event is
 * `recordIdentification`'s job, so the same function serves both the automatic
 * path and the Test Recognition diagnostic. `among` narrows the question to
 * those pets.
 */
export async function identifyPetFromMedia(
  db: Kysely<Database>,
  config: DeviceRecognitionConfigDTO,
  accountConfig: InferenceAccountConfig,
  mediaId: number,
  capturedAt?: Date,
  among: readonly number[] = [],
): Promise<PetIdentificationResult> {
  console.log(`Running pet identification for media ${mediaId}`);

  try {
    // Fetch the target media
    const targetMedia = await db
      .selectFrom('media')
      .select(['id', 'file_path', 'mime_type'])
      .where('id', '=', mediaId)
      .executeTakeFirst();

    if (!targetMedia) {
      console.warn(`Media ${mediaId} not found`);
      return unidentified('Media not found', 'missing_photo');
    }

    const targetImagePath = path.join(getMediaPath(), targetMedia.file_path);
    const targetImageBuffer = await fs.readFile(targetImagePath);
    const targetImageDataUrl = await resizeImageToBase64(targetImageBuffer);

    // 2. Load reference images for the pets this camera watches
    // Pets away at capture time are left out, as `isAttributionCandidate`
    // decides; a capture with no time (a diagnostic) offers every pet.
    const allPets = await db.selectFrom('pet').selectAll().execute();
    const present = capturedAt
      ? await attributionCandidatesAt(
          db,
          allPets.map((pet) => pet.id),
          capturedAt,
        )
      : null;
    const pets = allPets.filter(
      (pet) =>
        (!present || present.has(pet.id)) &&
        (among.length === 0 || among.includes(pet.id)),
    );
    const watched = watchedPets(pets, config);

    // Collect all media IDs across those pets in one pass
    const allMediaIds: number[] = [];
    for (const { mediaIds } of watched) {
      allMediaIds.push(...mediaIds);
    }

    // Batch-resolve all media IDs in a single query
    const mediaById = new Map<number, { id: number; file_path: string }>();
    if (allMediaIds.length > 0) {
      const uniqueIds = [...new Set(allMediaIds)];
      const mediaRows = await db
        .selectFrom('media')
        .select(['id', 'file_path'])
        .where('id', 'in', uniqueIds)
        .execute();
      for (const row of mediaRows) {
        mediaById.set(row.id, row);
      }
    }

    const referenceImages: Array<{
      pet_id: number;
      pet_name: string;
      images: string[];
    }> = [];

    for (const { pet, mediaIds } of watched) {
      const images: string[] = [];
      for (const id of mediaIds) {
        const media = mediaById.get(id);
        if (!media) continue;
        try {
          const imagePath = path.join(getMediaPath(), media.file_path);
          const imageBuffer = await fs.readFile(imagePath);
          const imageDataUrl = await resizeImageToBase64(imageBuffer);
          images.push(imageDataUrl);
        } catch (error) {
          console.warn(`Failed to load reference image ${id}:`, error);
        }
      }

      if (images.length > 0) {
        referenceImages.push({
          pet_id: pet.id,
          pet_name: pet.name,
          images,
        });
      }
    }

    if (referenceImages.length === 0) {
      console.warn(
        'No pets to compare against: none have reference images, or all of ' +
          'them are switched off',
      );
      return unidentified('No reference images', 'no_references');
    }

    // 3. Build the prompt: the user's scene context, then our candidate list
    const prompt = buildRecognitionPrompt(
      config.prompt_template,
      referenceImages.map(({ pet_name, images }) => ({
        petName: pet_name,
        imageCount: images.length,
      })),
    );

    // 4. Build OpenAI-compatible chat completion request
    const messages: Array<{
      role: 'system' | 'user';
      content:
        | string
        | Array<{ type: string; image_url?: { url: string }; text?: string }>;
    }> = [];

    messages.push({ role: 'system', content: RECOGNIZER_SYSTEM_MESSAGE });

    // User message with images
    const userContent: Array<{
      type: string;
      image_url?: { url: string };
      text?: string;
    }> = [];

    // Add prompt text
    userContent.push({
      type: 'text',
      text: prompt,
    });

    // Add reference images for each pet
    for (const { pet_name, images } of referenceImages) {
      userContent.push({
        type: 'text',
        text: `\n\nReference photos of ${pet_name}:`,
      });
      for (const imageUrl of images) {
        userContent.push({
          type: 'image_url',
          image_url: { url: imageUrl },
        });
      }
    }

    // Add the target image.
    // Phrased as a cause, not "who is the cat": the old wording presupposed a
    // cat and measurably pushed the model into naming one even for a person.
    // It stays here rather than in `prompt_template` because it is part of the
    // output contract, which is code's to own — the template supplies scene
    // context, not instructions.
    userContent.push({
      type: 'text',
      text: '\n\nWhat caused this new image?',
    });
    userContent.push({
      type: 'image_url',
      image_url: { url: targetImageDataUrl },
    });

    messages.push({
      role: 'user',
      content: userContent,
    });

    // 5. Call OpenRouter API
    const response = await fetch(`${accountConfig.base_url}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accountConfig.api_key}`,
      },
      body: JSON.stringify({
        model: config.model ?? DEFAULT_RECOGNIZER_MODEL,
        messages,
        max_tokens: 50,
        temperature: 0.1,
      }),
      signal: AbortSignal.timeout(INFERENCE_TIMEOUT_MS),
    });

    if (!response.ok) {
      const errorText = (
        await readBodyWithin(response, INFERENCE_MAX_BYTES)
      ).toString('utf8');
      throw new InferenceRefused(response.status, errorText);
    }

    const result = JSON.parse(
      (await readBodyWithin(response, INFERENCE_MAX_BYTES)).toString('utf8'),
    );
    const rawResponse =
      result.choices[0]?.message?.content?.trim() || 'unknown';

    console.log(`AI response: ${rawResponse}`);

    // 6. Parse response to match pet name
    //
    // Only pets the model was actually shown. Matching against every pet in
    // the database would let an excluded one back in through the answer: the
    // model can name a cat it was never offered — from the scene description,
    // or from a plain wrong guess — and a substring match would then attribute
    // the event to a pet this camera is configured never to see.
    const candidates = referenceImages.map(({ pet_id, pet_name }) => ({
      id: pet_id,
      name: pet_name,
    }));
    const identification = resolveIdentification(rawResponse, candidates);
    console.log(
      `AI verdict: ${identification.caused_by} (${identification.pet_name})`,
    );
    return identification;
  } catch (error) {
    console.error(`Failed to identify pet:`, error);
    throw error;
  }
}
