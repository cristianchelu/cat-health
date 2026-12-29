import type {
  PostUploadResponseDTO,
  PutEventAttachmentsRequestDTO,
  GetEventsQueryDTO,
  GetEventsResponseDTO,
  GetFirstEventQueryDTO,
  GetFirstEventResponseDTO,
  GetEventDTO,
  GetEventWithChildrenDTO,
  PostEventRequestDTO,
  DeleteEventResponseDTO,
  PatchEventRequestDTO,
  PatchEventResponseDTO,
  GetPetsResponseDTO,
  GetPetResponseDTO,
  PutPetPresenceRequestDTO,
  PutPetPresenceResponseDTO,
  WeightTrendsResponseDTO,
  WeightTrendQueryDTO,
  WaterTrendsResponseDTO,
  WaterTrendQueryDTO,
  FoodTrendsResponseDTO,
  FoodTrendQueryDTO,
  LitterboxTrendsResponseDTO,
  LitterboxTrendQueryDTO,
  PostPetRequestDTO,
  PatchPetRequestDTO,
  DeletePetResponseDTO,
  GetEventMediaResponseDTO,
  GetEventHistoryResponseDTO,
  PostEventUndoResponseDTO,
  EventType,
  GetDietaryNeedsResponse,
  PutDietaryNeedsRequest,
} from 'shared';

import apiClient from './apiClient';

export async function addEvent(input: PostEventRequestDTO) {
  const { data } = await apiClient.post<GetEventDTO>('/events', input);
  return data;
}

export async function getPets() {
  const { data } = await apiClient.get<GetPetsResponseDTO>('/pets');
  return data;
}

export async function getPet(id: number) {
  const { data } = await apiClient.get<GetPetResponseDTO>(`/pets/${id}`);
  return data;
}

export async function createPet(input: PostPetRequestDTO) {
  const { data } = await apiClient.post<GetPetResponseDTO>('/pets', input);
  return data;
}

export async function updatePet(id: number, input: PatchPetRequestDTO) {
  const { data } = await apiClient.patch<GetPetResponseDTO>(
    `/pets/${id}`,
    input,
  );
  return data;
}

export async function deletePet(id: number) {
  const { data } = await apiClient.delete<DeletePetResponseDTO>(`/pets/${id}`);
  return data;
}

export async function setPetPresence(
  id: number,
  input: PutPetPresenceRequestDTO,
) {
  const { data } = await apiClient.put<PutPetPresenceResponseDTO>(
    `/pets/${id}/presence`,
    input,
  );
  return data;
}

export async function closePetProfile(id: number) {
  const { data } = await apiClient.post<GetPetResponseDTO>(
    `/pets/${id}/close-profile`,
  );
  return data;
}

export async function reopenPetProfile(id: number) {
  const { data } = await apiClient.post<GetPetResponseDTO>(
    `/pets/${id}/reopen-profile`,
  );
  return data;
}

export async function uploadPetAvatar(id: number, file: File) {
  const form = new FormData();
  form.append('avatar', file);
  await apiClient.post(`/pets/${id}/avatar`, form);
}

export async function deletePetAvatar(id: number) {
  await apiClient.delete(`/pets/${id}/avatar`);
}

export async function getEvents(query: GetEventsQueryDTO) {
  const { data } = await apiClient.get<GetEventsResponseDTO>('/events', {
    params: query,
  });
  return data;
}

/** When the oldest or newest matching event happened, or null without one. */
export async function getFirstEventTime(query: GetFirstEventQueryDTO) {
  const { data } = await apiClient.get<GetFirstEventResponseDTO>(
    '/events/first',
    { params: query },
  );
  return data.timestamp;
}

/**
 * Newest-first events of one type for a pet — the log flow's recents, without
 * dragging a whole day of litterbox and presence rows across the wire.
 */
export async function getRecentPetEventsByType(
  petId: number,
  eventType: EventType,
  limit: number,
) {
  const { data } = await apiClient.get<GetEventsResponseDTO>('/events', {
    params: { pet_id: petId, eventType, limit },
  });
  return data;
}

export async function getEventById(eventId: number) {
  const { data } = await apiClient.get<GetEventWithChildrenDTO>(
    `/events/${eventId}`,
  );
  return data;
}

export async function deleteEvent(eventId: number) {
  const { data } = await apiClient.delete<DeleteEventResponseDTO>(
    `/events/${eventId}`,
  );
  return data;
}

export async function getEventHistory(eventId: number) {
  const { data } = await apiClient.get<GetEventHistoryResponseDTO>(
    `/events/${eventId}/history`,
  );
  return data;
}

/** Takes back or puts back the save `targetId`; answers null for an event that is now deleted. */
export async function stepEventHistory(
  eventId: number,
  step: 'undo' | 'redo',
  targetId: number,
) {
  const { data } = await apiClient.post<PostEventUndoResponseDTO>(
    `/events/${eventId}/${step}`,
    { target_id: targetId },
  );
  return data.event;
}

export async function updateEvent(
  eventId: number,
  input: PatchEventRequestDTO,
) {
  const { data } = await apiClient.patch<PatchEventResponseDTO>(
    `/events/${eventId}`,
    input,
  );
  return data;
}

/** Holds a file until the event it is attached to is saved. */
export async function uploadAttachment(file: File) {
  const form = new FormData();
  form.append('file', file);
  const { data } = await apiClient.post<PostUploadResponseDTO>(
    '/uploads',
    form,
  );
  return data;
}

export async function putEventAttachments(
  eventId: number,
  input: PutEventAttachmentsRequestDTO,
) {
  const { data } = await apiClient.put<GetEventMediaResponseDTO>(
    `/events/${eventId}/attachments`,
    input,
  );
  return data;
}

export async function analyzeLitterboxEvent(eventId: number) {
  const { data } = await apiClient.post<GetEventDTO>(
    `/events/${eventId}/analyze`,
  );
  return data;
}

export async function getPetWeightTrends(
  petId: number,
  query: WeightTrendQueryDTO,
) {
  const { data } = await apiClient.get<WeightTrendsResponseDTO>(
    `/events/weight-trends/${petId}`,
    {
      params: query,
    },
  );
  return data;
}

export async function getPetWaterTrends(
  petId: number,
  query: WaterTrendQueryDTO,
) {
  const { data } = await apiClient.get<WaterTrendsResponseDTO>(
    `/events/water-trends/${petId}`,
    {
      params: query,
    },
  );
  return data;
}

export async function getPetFoodTrends(
  petId: number,
  query: FoodTrendQueryDTO,
) {
  const { data } = await apiClient.get<FoodTrendsResponseDTO>(
    `/events/food-trends/${petId}`,
    {
      params: query,
    },
  );
  return data;
}

export async function getPetLitterboxTrends(
  petId: number,
  query: LitterboxTrendQueryDTO,
) {
  const { data } = await apiClient.get<LitterboxTrendsResponseDTO>(
    `/events/litterbox-trends/${petId}`,
    {
      params: query,
    },
  );
  return data;
}

export async function getPetConfirmedEventMedia(
  deviceId: number,
  petId: number,
) {
  const { data: eventsResponse } = await apiClient.get<GetEventsResponseDTO>(
    '/events',
    {
      params: {
        device_id: deviceId,
        pet_id: petId,
        pet_confirmed: true,
        limit: 100,
      },
    },
  );

  // For each event, fetch its media and keep one representative snapshot frame
  const allMedia: GetEventMediaResponseDTO = [];
  for (const event of eventsResponse.data) {
    try {
      const { data: media } = await apiClient.get<GetEventMediaResponseDTO>(
        `/events/${event.id}/media`,
      );
      const images = media.filter((m) => m.mime_type.startsWith('image/'));
      if (images.length === 0) continue;

      const snapshotFrame =
        images.find((m) => m.relation === 'snapshot') ??
        images.reduce((earliest, item) => {
          const earliestIndex = earliest.metadata?.frameIndex ?? 0;
          const itemIndex =
            item.metadata?.frameIndex ?? Number.MAX_SAFE_INTEGER;
          return itemIndex < earliestIndex ? item : earliest;
        });

      allMedia.push(snapshotFrame);
    } catch (error) {
      console.error(`Failed to fetch media for event ${event.id}:`, error);
    }
  }

  console.log('Total media found:', allMedia.length);
  return allMedia;
}

/** A pet's food and water bands and target weight, as set and as they resolve today. */
export async function getPetDietaryNeeds(petId: number, timezone: string) {
  const { data } = await apiClient.get<GetDietaryNeedsResponse>(
    `/pets/${petId}/dietary-needs`,
    { params: { timezone } },
  );
  return data;
}

/** Saves the parts of a pet's dietary needs that changed, and returns them as they then resolve. */
export async function putPetDietaryNeeds(
  petId: number,
  change: PutDietaryNeedsRequest,
  timezone: string,
) {
  const { data } = await apiClient.put<GetDietaryNeedsResponse>(
    `/pets/${petId}/dietary-needs`,
    change,
    { params: { timezone } },
  );
  return data;
}
