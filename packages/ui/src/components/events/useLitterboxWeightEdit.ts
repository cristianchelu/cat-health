import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  CAT_WEIGHT_RANGE_G,
  type GetEventChildDTO,
  type GetEventListItemDTO,
  type GetEventWithChildrenDTO,
  type PatchEventRequestDTO,
} from 'shared';
import { reidentifyLitterboxVisits } from '@/api/devices';
import {
  invalidateQueriesAfterEventPatch,
  useUpdateEvent,
} from '@/hooks/queries/eventQueries';
import { MeasureOutOfRangeError } from './eventMeasures';

export type LitterboxWeightParentEvent =
  | GetEventWithChildrenDTO
  | (GetEventListItemDTO & { children?: GetEventChildDTO[] });

/** The cat's weight is a child `weight_measurement` of the visit, not a field on it. */
export function findWeightChild(
  parent: LitterboxWeightParentEvent,
): GetEventChildDTO | undefined {
  return parent.children?.find(
    (child) => child.data.type === 'weight_measurement',
  );
}

export function gramsToKgInput(grams: number): string {
  return (grams / 1000).toFixed(2);
}

export function gramsToKgDisplay(grams: number): string {
  return `${gramsToKgInput(grams)} kg`;
}

/** `null` for blank — the caller reads that as "remove the reading", not as zero. */
export function parseKgInput(value: string): number | null {
  const trimmed = value.trim();
  if (trimmed === '') return null;
  const kg = Number.parseFloat(trimmed);
  if (!Number.isFinite(kg)) return null;
  return Math.round(kg * 1000);
}

/** Throws when no cat weighs that; null removes the reading. */
function requireCatWeight(grams: number | null): number | null {
  if (grams === null) return null;
  if (grams < CAT_WEIGHT_RANGE_G.min || grams > CAT_WEIGHT_RANGE_G.max) {
    throw new MeasureOutOfRangeError('weight');
  }
  return grams;
}

/** What a save changes on the visit besides its weight. */
export type LitterboxVisitPatch = Omit<PatchEventRequestDTO, 'cat_weight_g'>;

interface SaveWeightOptions {
  /** Run the visits after this one again, now that a cat weighs something else. */
  reidentify?: boolean;
  /** Saved in the same request, so one undo takes back all of it. */
  alongWith?: LitterboxVisitPatch;
}

/**
 * Writing a visit's cat weight: correct the reading, add one the sensor never
 * took, or remove one that is false (null).
 *
 * Shared by the edit form and the annotation workspace so the two cannot drift
 * on what a weight edit invalidates.
 */
export function useLitterboxWeightEdit(
  parentEvent: LitterboxWeightParentEvent,
) {
  const queryClient = useQueryClient();
  const { mutateAsync: updateEvent, isPending: isSaving } = useUpdateEvent();

  const weightChild = findWeightChild(parentEvent);
  const weightGrams =
    weightChild?.data.type === 'weight_measurement'
      ? weightChild.data.weight
      : null;

  const saveWeight = React.useCallback(
    async (
      grams: number | null,
      { reidentify = false, alongWith }: SaveWeightOptions = {},
    ) => {
      await updateEvent({
        eventId: parentEvent.id,
        data: { ...alongWith, cat_weight_g: requireCatWeight(grams) },
      });

      if (reidentify && parentEvent.device_id != null) {
        await reidentifyLitterboxVisits(
          parentEvent.device_id,
          parentEvent.timestamp,
        );
        invalidateQueriesAfterEventPatch(queryClient, parentEvent);
        await queryClient.invalidateQueries({ queryKey: ['litterboxTrends'] });
      }

      await queryClient.invalidateQueries({
        queryKey: ['event', parentEvent.id],
      });
      // The answer names the cat the weight now belongs to; both histories moved.
      await queryClient.invalidateQueries({ queryKey: ['weightTrends'] });
    },
    [parentEvent, queryClient, updateEvent],
  );

  return { weightChild, weightGrams, saveWeight, isSaving };
}
