import * as React from 'react';
import { isAxiosError } from 'axios';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { QueryClient } from '@tanstack/react-query';
import apiClient from '@/api/apiClient';
import {
  type EventDataDTO,
  type GetEventDTO,
  type GetEventsResponseDTO,
  type GetEventMediaResponseDTO,
  type GetEventWithChildrenDTO,
  type PatchEventRequestDTO,
  type PutEventAttachmentsRequestDTO,
} from 'shared';
import { reidentifyLitterboxVisits } from '@/api/devices';
import {
  analyzeLitterboxEvent,
  putEventAttachments,
  updateEvent,
  deleteEvent,
  getEventHistory,
  getPetConfirmedEventMedia,
  stepEventHistory,
} from '@/api/pets';

/**
 * Replaces one row in every cached `deviceAnnotationEvents` page when present.
 * Call with the server `GetEventDTO` after analyze or PATCH — avoids refetching the whole list.
 */
export function mergeGetEventIntoDeviceAnnotationCaches(
  queryClient: QueryClient,
  event: GetEventDTO,
): void {
  queryClient.setQueriesData<GetEventsResponseDTO | undefined>(
    { queryKey: ['deviceAnnotationEvents'] },
    (old) => {
      if (old?.data == null) return old;
      const idx = old.data.findIndex((e) => e.id === event.id);
      if (idx === -1) return old;
      const nextData = old.data.slice();
      nextData[idx] = event;
      return { ...old, data: nextData };
    },
  );
}

/**
 * Detail query + annotation list rows. Pair with {@link invalidateQueriesAfterEventPatch}.
 *
 * The PATCH body carries no `children`, so splicing it over the detail cache
 * wholesale would un-load children an open surface is mid-render on (the
 * litterbox drawer's cat-weight fact reads them). The cached children are
 * kept and the detail query invalidated instead: the row updates instantly,
 * and whatever the server reconciled on the children catches up on refetch.
 */
export function applyServerEventToEventCaches(
  queryClient: QueryClient,
  event: GetEventDTO,
): void {
  queryClient.setQueryData<GetEventDTO | GetEventWithChildrenDTO>(
    ['event', event.id],
    (old) =>
      old != null && 'children' in old
        ? { ...event, children: old.children }
        : event,
  );
  queryClient.invalidateQueries({ queryKey: ['event', event.id] });
  mergeGetEventIntoDeviceAnnotationCaches(queryClient, event);
}

/**
 * Invalidate list queries that are not updated by {@link applyServerEventToEventCaches}.
 * Call `applyServerEventToEventCaches(queryClient, result)` first when you have the patched event body.
 *
 * A food patch moves water too, through the moisture child, and a visit carries
 * a weight. With no event in hand (a delete), assume any trend could have moved.
 */
export function invalidateQueriesAfterEventPatch(
  queryClient: QueryClient,
  patchedEvent?: { data: { type: EventDataDTO['type'] } },
) {
  queryClient.invalidateQueries({ queryKey: ['deviceEvents'] });
  queryClient.invalidateQueries({ queryKey: ['petEvents'] });
  const type = patchedEvent?.data.type;
  if (type == null || type === 'food_intake' || type === 'water_intake') {
    queryClient.invalidateQueries({ queryKey: ['foodTrends'] });
    queryClient.invalidateQueries({ queryKey: ['waterTrends'] });
  }
  if (
    type == null ||
    type === 'litterbox_use' ||
    type === 'litterbox_maintenance' ||
    type === 'weight_measurement'
  ) {
    queryClient.invalidateQueries({ queryKey: ['litterboxTrends'] });
    queryClient.invalidateQueries({ queryKey: ['weightTrends'] });
  }
}

/**
 * PATCH an event and invalidate the same queries as {@link useUpdateEvent}, without using
 * `useMutation`. `useMutation` subscribes via `useSyncExternalStore` and forces a re-render on
 * every mutation state transition — bad for interaction-heavy UIs (e.g. annotation chart drags).
 */
export function usePatchEvent() {
  const queryClient = useQueryClient();
  const pendingRef = React.useRef(0);
  const [isPatching, setIsPatching] = React.useState(false);

  const patchEvent = React.useCallback(
    async (variables: { eventId: number; data: PatchEventRequestDTO }) => {
      pendingRef.current += 1;
      if (pendingRef.current === 1) setIsPatching(true);
      try {
        const result = await updateEvent(variables.eventId, variables.data);
        applyServerEventToEventCaches(queryClient, result);
        invalidateQueriesAfterEventPatch(queryClient, result);
        return result;
      } finally {
        pendingRef.current -= 1;
        if (pendingRef.current <= 0) {
          pendingRef.current = 0;
          setIsPatching(false);
        }
      }
    },
    [queryClient],
  );

  return { patchEvent, isPatching };
}

export const useEventMedia = (eventId: number, enabled: boolean = true) => {
  return useQuery({
    queryKey: ['events', eventId, 'media'],
    queryFn: async () => {
      const response = await apiClient.get<GetEventMediaResponseDTO>(
        `events/${eventId}/media`,
      );
      return response.data;
    },
    enabled,
  });
};

export function useUpdateEvent() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      eventId,
      data,
    }: {
      eventId: number;
      data: PatchEventRequestDTO;
    }) => updateEvent(eventId, data),
    onSuccess: (data) => {
      applyServerEventToEventCaches(queryClient, data);
      invalidateQueriesAfterEventPatch(queryClient, data);
    },
  });
}

/** Saves an event's whole attachment list; the answer is its media as they now stand. */
export function useSaveEventAttachments(eventId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: PutEventAttachmentsRequestDTO) =>
      putEventAttachments(eventId, input),
    onSuccess: (media) => {
      queryClient.setQueryData(['events', eventId, 'media'], media);
    },
  });
}

export function useDeleteEvent() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (eventId: number) => deleteEvent(eventId),
    onSuccess: (_data, eventId) => {
      // The deleted row is gone, so its type is unknown here — the funnel
      // treats that as "could have moved either trend". Deleting a meal must
      // move the overview cards exactly like editing it to zero does.
      invalidateQueriesAfterEventPatch(queryClient);
      queryClient.invalidateQueries({ queryKey: ['event', eventId] });
    },
  });
}

/** Kept under the event's own key, so whatever changes the event refreshes it. */
export function useEventHistory(eventId: number) {
  return useQuery({
    queryKey: ['event', eventId, 'history'],
    queryFn: () => getEventHistory(eventId),
    staleTime: 0,
  });
}

/** Undo or redo of any kind of save, so it refreshes what an edit or a delete would. */
function useHistoryMutation<TVariables extends { eventId: number }>(
  mutationFn: (variables: TVariables) => Promise<GetEventDTO | null>,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: (event) => {
      if (event) applyServerEventToEventCaches(queryClient, event);
      invalidateQueriesAfterEventPatch(queryClient);
    },
    // Pending until the new history is in, a refused step's too. A refresh that
    // `onSuccess` started is waited for, not started again. A server that never
    // answered has no newer history to wait for.
    onSettled: (_event, error, { eventId }) => {
      const refreshed = queryClient.invalidateQueries(
        { queryKey: ['event', eventId] },
        { cancelRefetch: false },
      );
      if (isAxiosError(error) && !error.response) return;
      return refreshed;
    },
  });
}

export const useStepEventHistory = () =>
  useHistoryMutation(
    ({
      eventId,
      step,
      targetId,
    }: {
      eventId: number;
      step: 'undo' | 'redo';
      targetId: number;
    }) => stepEventHistory(eventId, step, targetId),
  );

/**
 * Brings a deleted event back by undoing the delete, which is the last save of
 * an event that is still deleted. One restored elsewhere is only read anew.
 */
export const useRestoreEvent = () =>
  useHistoryMutation(async ({ eventId }: { eventId: number }) => {
    const { lines, undo_id } = await getEventHistory(eventId);
    const lastSave = lines.find(({ id }) => id === undo_id);
    if (undo_id === null || lastSave?.action !== 'delete') return null;
    return stepEventHistory(eventId, 'undo', undo_id);
  });

/** Works out again whose the visits after this one were, by the weights as they are now. */
export function useReidentifyLaterVisits() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ deviceId, after }: { deviceId: number; after: string }) =>
      reidentifyLitterboxVisits(deviceId, after),
    onSuccess: () => {
      invalidateQueriesAfterEventPatch(queryClient, {
        data: { type: 'litterbox_use' },
      });
      queryClient.invalidateQueries({ queryKey: ['event'] });
    },
  });
}

export function useAnalyzeLitterboxEvent() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (eventId: number) => analyzeLitterboxEvent(eventId),
    onSuccess: (data) => {
      applyServerEventToEventCaches(queryClient, data);
      invalidateQueriesAfterEventPatch(queryClient, data);
    },
  });
}

export const usePetConfirmedEventMedia = (
  deviceId: number,
  petId: number,
  enabled: boolean = true,
) => {
  return useQuery({
    queryKey: ['petConfirmedEventMedia', deviceId, petId],
    queryFn: () => getPetConfirmedEventMedia(deviceId, petId),
    enabled,
  });
};
