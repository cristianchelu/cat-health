import { Type } from '@fastify/type-provider-typebox';
import Compile from 'typebox/compile';
import { isRecord } from 'shared';

import {
  keepValidItems,
  Maybe,
  type SkipItem,
  validItem,
} from '../../../../lib/responseShape.ts';
import {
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
  const envelope = validItem(FeedingEnvelopeCheck, feeding, path, skip);
  if (envelope === undefined) return undefined;

  const { datapoints } = envelope;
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
    const entry = validItem(TimelineEntryShellCheck, raw, entryPath, skip);
    if (entry === undefined) continue;
    kept.push({
      ...entry,
      feeding: readFeeding(feeding, `${entryPath}/feeding`, skip),
    });
  }
  return kept;
}
