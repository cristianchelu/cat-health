import { Type } from '@fastify/type-provider-typebox';
import Compile from 'typebox/compile';
import { isRecord } from 'shared';

import {
  Maybe,
  SurePetCloudDeviceSchema,
  SurePetCloudPetSchema,
  SurePetControlRequestSchema,
  SurePetDeviceTagSchema,
  SurePetFeedingDatapointSchema,
  SurePetMeStartDataSchema,
  SurePetTimelineEntryShellSchema,
  type SurePetTimelineEntry,
  type SurePetTimelineFeeding,
} from './types.ts';

/** A compiled schema, as `SurePetClient.request` and the item filters use one. */
export interface ResponseCheck<T> {
  Check(value: unknown): value is T;
  Errors(value: unknown): Array<{ instancePath: string; message: string }>;
}

/**
 * A response whose top-level shape no longer matches what the code reads. The
 * cloud has changed under us, so the account is unhealthy until it changes
 * back or the code catches up.
 */
export class SurePetResponseShapeError extends Error {
  /** JSON path of the first mismatch, from the TypeBox error. */
  readonly path: string;

  constructor(request: string, path: string, detail: string) {
    super(
      `SurePet ${request} answered an unexpected shape at ${path || '/'}: ${detail}`,
    );
    this.name = 'SurePetResponseShapeError';
    this.path = path;
  }
}

/** One list item dropped because it failed its check. */
export interface SurePetSkippedItem {
  request: string;
  /** JSON path of the first mismatch from the top of the response. */
  path: string;
  detail: string;
}

export type SkipItem = (path: string, detail: string) => void;

function firstError<T>(
  check: ResponseCheck<T>,
  value: unknown,
): { path: string; detail: string } {
  const [error] = check.Errors(value);
  return {
    path: error?.instancePath ?? '',
    detail: error?.message ?? 'does not match',
  };
}

/** The value as `check` types it, or a `SurePetResponseShapeError`. */
export function requireShape<T>(
  check: ResponseCheck<T>,
  value: unknown,
  request: string,
): T {
  if (check.Check(value)) return value;
  const { path, detail } = firstError(check, value);
  throw new SurePetResponseShapeError(request, path, detail);
}

/** The items that pass `check`; each one that does not is handed to `skip`. */
export function keepValidItems<T>(
  check: ResponseCheck<T>,
  items: readonly unknown[],
  path: string,
  skip: SkipItem,
): T[] {
  const kept: T[] = [];
  for (const [index, item] of items.entries()) {
    if (check.Check(item)) {
      kept.push(item);
      continue;
    }
    const error = firstError(check, item);
    skip(`${path}/${index}${error.path}`, error.detail);
  }
  return kept;
}

const listEnvelope = Type.Object({
  data: Maybe(Type.Array(Type.Unknown())),
});

export const ListEnvelopeCheck = Compile(listEnvelope);
/** An empty `control/status` body reads as nothing pending. */
export const ControlStatusEnvelopeCheck = Compile(
  Type.Union([listEnvelope, Type.Null()]),
);
export const MeStartEnvelopeCheck = Compile(
  Type.Object({ data: Maybe(SurePetMeStartDataSchema) }),
);
export const DeviceEnvelopeCheck = Compile(
  Type.Object({ data: Maybe(SurePetCloudDeviceSchema) }),
);
/** A write's reply is read field by field where it is used. */
export const AnyBodyCheck = Compile(Type.Unknown());

export const CloudPetCheck = Compile(SurePetCloudPetSchema);
export const CloudDeviceCheck = Compile(SurePetCloudDeviceSchema);
export const DeviceTagOrNullCheck = Compile(
  Type.Union([SurePetDeviceTagSchema, Type.Null()]),
);
export const ControlRequestCheck = Compile(SurePetControlRequestSchema);

const TimelineEntryShellCheck = Compile(SurePetTimelineEntryShellSchema);
const FeedingEnvelopeCheck = Compile(
  Type.Object({ datapoints: Maybe(Type.Array(Type.Unknown())) }),
);
const FeedingDatapointCheck = Compile(SurePetFeedingDatapointSchema);

/** An entry's report with only the datapoints that pass their check. */
function readFeeding(
  feeding: unknown,
  path: string,
  skip: SkipItem,
): SurePetTimelineFeeding | null | undefined {
  if (feeding === undefined || feeding === null) return feeding;
  if (!FeedingEnvelopeCheck.Check(feeding)) {
    const error = firstError(FeedingEnvelopeCheck, feeding);
    skip(`${path}${error.path}`, error.detail);
    return undefined;
  }

  const { datapoints } = feeding;
  if (datapoints === undefined || datapoints === null) return { datapoints };
  return {
    datapoints: keepValidItems(
      FeedingDatapointCheck,
      datapoints,
      `${path}/datapoints`,
      skip,
    ),
  };
}

/**
 * Timeline entries that pass their check. An entry is an item, and so is each
 * datapoint of the report it carries: a bad datapoint costs only itself.
 */
export function readTimelineEntries(
  entries: readonly unknown[],
  path: string,
  skip: SkipItem,
): SurePetTimelineEntry[] {
  const kept: SurePetTimelineEntry[] = [];
  for (const [index, raw] of entries.entries()) {
    const entryPath = `${path}/${index}`;
    const feeding = isRecord(raw) ? raw.feeding : undefined;
    if (!TimelineEntryShellCheck.Check(raw)) {
      const error = firstError(TimelineEntryShellCheck, raw);
      skip(`${entryPath}${error.path}`, error.detail);
      continue;
    }
    kept.push({
      ...raw,
      feeding: readFeeding(feeding, `${entryPath}/feeding`, skip),
    });
  }
  return kept;
}
