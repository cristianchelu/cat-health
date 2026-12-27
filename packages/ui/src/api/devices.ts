import type {
  PatchDeviceSettingsRequestDTO,
  RunDeviceActionRequestDTO,
  RunProcedureStepRequestDTO,
  DeviceWriteAppliedDTO,
  GetEventsResponseDTO,
  GetDeviceResponseDTO,
  GetDevicesResponseDTO,
  PostDeviceRequestDTO,
  PatchDeviceRequestDTO,
  GetProviderAccountsResponseDTO,
  PostProviderAccountRequestDTO,
  PatchProviderAccountRequestDTO,
  ProviderAccountDTO,
  GetDiscoveredDevicesResponseDTO,
  GetProviderRemotePetsResponseDTO,
  GetAccountPublishingResponseDTO,
  GetProvidersResponseDTO,
  PutDeviceCameraRequestDTO,
  PatchDeviceCameraRequestDTO,
  GetDevicePreviewsResponseDTO,
  PutDeviceRecognitionRequestDTO,
  PatchDeviceRecognitionRequestDTO,
  PostDeviceTestIdentifyRequestDTO,
  PostDeviceTestIdentifyResponseDTO,
  ReidentifyLitterboxVisitsResponseDTO,
  LiveFeedSessionDTO,
  PostLiveFeedSignalBodyDTO,
  PostLiveFeedSignalResponseDTO,
  GetDeviceRosterResponseDTO,
  PutDevicePetLinksBodyDTO,
} from 'shared';
import apiClient from './apiClient';

export async function getProviders() {
  const { data } =
    await apiClient.get<GetProvidersResponseDTO>('/devices/providers');
  return data;
}

export async function getProviderAccounts() {
  const { data } =
    await apiClient.get<GetProviderAccountsResponseDTO>('/devices/accounts');
  return data;
}

export async function createProviderAccount(
  input: PostProviderAccountRequestDTO,
) {
  const { data } = await apiClient.post<ProviderAccountDTO>(
    '/devices/accounts',
    input,
  );
  return data;
}

export async function getProviderAccount(id: number) {
  const { data } = await apiClient.get<ProviderAccountDTO>(
    `/devices/accounts/${id}`,
  );
  return data;
}

export async function updateProviderAccount(
  id: number,
  input: PatchProviderAccountRequestDTO,
) {
  const { data } = await apiClient.patch<ProviderAccountDTO>(
    `/devices/accounts/${id}`,
    input,
  );
  return data;
}

export async function reloadProviderAccount(id: number) {
  const { data } = await apiClient.post<ProviderAccountDTO>(
    `/devices/accounts/${id}/reload`,
  );
  return data;
}

export async function getRemotePets(accountId: number) {
  const { data } = await apiClient.get<GetProviderRemotePetsResponseDTO>(
    `/devices/accounts/${accountId}/remote-pets`,
  );
  return data;
}

export async function getAccountPublishing(accountId: number) {
  const { data } = await apiClient.get<GetAccountPublishingResponseDTO>(
    `/devices/accounts/${accountId}/publishing`,
  );
  return data;
}

export async function clearAccountPublishing(accountId: number) {
  await apiClient.delete(`/devices/accounts/${accountId}/publishing`);
}

export async function discoverDevices(accountId: number) {
  const { data } = await apiClient.get<GetDiscoveredDevicesResponseDTO>(
    `/devices/accounts/${accountId}/discover`,
  );
  return data;
}

export async function getDevices() {
  const { data } = await apiClient.get<GetDevicesResponseDTO>('/devices');
  return data;
}

export async function getDevicePreviews() {
  const { data } =
    await apiClient.get<GetDevicePreviewsResponseDTO>('/devices/previews');
  return data;
}

export async function getDevice(id: number) {
  const { data } = await apiClient.get<GetDeviceResponseDTO>(`/devices/${id}`);
  return data;
}

export async function addDevice(input: PostDeviceRequestDTO) {
  const { data } = await apiClient.post<GetDeviceResponseDTO>(
    '/devices',
    input,
  );
  return data;
}

export async function updateDevice(
  deviceId: number,
  input: PatchDeviceRequestDTO,
) {
  const { data } = await apiClient.patch<GetDeviceResponseDTO>(
    `/devices/${deviceId}`,
    input,
  );
  return data;
}

export async function patchDeviceSettings(
  deviceId: number,
  patch: PatchDeviceSettingsRequestDTO,
) {
  const { data } = await apiClient.patch<DeviceWriteAppliedDTO>(
    `/devices/${deviceId}/settings`,
    patch,
  );
  return data;
}

/** What a device should hold about each linked pet, and what it holds. */
export async function getDeviceRoster(deviceId: number) {
  const { data } = await apiClient.get<GetDeviceRosterResponseDTO>(
    `/devices/${deviceId}/roster`,
  );
  return data;
}

export async function putDevicePetLinks(
  deviceId: number,
  links: PutDevicePetLinksBodyDTO,
) {
  const { data } = await apiClient.put<PutDevicePetLinksBodyDTO>(
    `/devices/${deviceId}/pet-links`,
    links,
  );
  return data;
}

export async function runDeviceAction(
  deviceId: number,
  key: string,
  args: RunDeviceActionRequestDTO = {},
) {
  const { data } = await apiClient.post<DeviceWriteAppliedDTO>(
    `/devices/${deviceId}/actions/${encodeURIComponent(key)}`,
    args,
  );
  return data;
}

export async function runProcedureStep(
  deviceId: number,
  key: string,
  step: string,
  inputs: RunProcedureStepRequestDTO = {},
) {
  const { data } = await apiClient.post<DeviceWriteAppliedDTO>(
    `/devices/${deviceId}/procedures/${encodeURIComponent(key)}/steps/${encodeURIComponent(step)}`,
    inputs,
  );
  return data;
}

export async function getDeviceEvents(
  deviceId: number,
  startTime?: string,
  endTime?: string,
) {
  const params: Record<string, unknown> = { device_id: deviceId };
  if (startTime) {
    params.startTime = startTime;
  }
  if (endTime) {
    params.endTime = endTime;
  }
  const { data } = await apiClient.get<GetEventsResponseDTO>('/events', {
    params,
  });
  return data;
}

export async function getDeviceAnnotationEvents(
  deviceId: number,
  opts: { limit?: number; offset?: number; human_reviewed?: boolean } = {},
) {
  const params: Record<string, unknown> = {
    device_id: deviceId,
    limit: opts.limit ?? 100,
    offset: opts.offset ?? 0,
  };
  if (opts.human_reviewed !== undefined) {
    params.human_reviewed = opts.human_reviewed;
  }
  const { data } = await apiClient.get<GetEventsResponseDTO>('/events', {
    params,
  });
  return data;
}

export async function linkDeviceCamera(
  deviceId: number,
  input: PutDeviceCameraRequestDTO,
) {
  const { data } = await apiClient.put<GetDeviceResponseDTO>(
    `/devices/${deviceId}/camera`,
    input,
  );
  return data;
}

export async function updateDeviceCameraConfig(
  deviceId: number,
  input: PatchDeviceCameraRequestDTO,
) {
  const { data } = await apiClient.patch<GetDeviceResponseDTO>(
    `/devices/${deviceId}/camera`,
    input,
  );
  return data;
}

export async function unlinkDeviceCamera(deviceId: number) {
  const { data } = await apiClient.delete<GetDeviceResponseDTO>(
    `/devices/${deviceId}/camera`,
  );
  return data;
}

export async function linkDeviceRecognition(
  deviceId: number,
  input: PutDeviceRecognitionRequestDTO,
) {
  const { data } = await apiClient.put<GetDeviceResponseDTO>(
    `/devices/${deviceId}/recognition`,
    input,
  );
  return data;
}

export async function updateDeviceRecognitionConfig(
  deviceId: number,
  input: PatchDeviceRecognitionRequestDTO,
) {
  const { data } = await apiClient.patch<GetDeviceResponseDTO>(
    `/devices/${deviceId}/recognition`,
    input,
  );
  return data;
}

export async function unlinkDeviceRecognition(deviceId: number) {
  const { data } = await apiClient.delete<GetDeviceResponseDTO>(
    `/devices/${deviceId}/recognition`,
  );
  return data;
}

export async function testDeviceIdentification(
  deviceId: number,
  input: PostDeviceTestIdentifyRequestDTO,
) {
  const { data } = await apiClient.post<PostDeviceTestIdentifyResponseDTO>(
    `/devices/${deviceId}/test-identify`,
    input,
  );
  return data;
}

export async function reidentifyLitterboxVisits(
  deviceId: number,
  after: string,
) {
  const { data } = await apiClient.post<ReidentifyLitterboxVisitsResponseDTO>(
    `/devices/${deviceId}/litterbox-visits/reidentify`,
    {},
    { params: { after } },
  );
  return data;
}

export async function getLiveFeedSession(
  deviceId: number,
  signal?: AbortSignal,
) {
  const { data } = await apiClient.get<LiveFeedSessionDTO>(
    `/devices/${deviceId}/live-feed`,
    { signal },
  );
  return data;
}

export async function signalLiveFeed(
  deviceId: number,
  input: PostLiveFeedSignalBodyDTO,
  signal?: AbortSignal,
) {
  const { data } = await apiClient.post<PostLiveFeedSignalResponseDTO>(
    `/devices/${deviceId}/live-feed/signal`,
    input,
    { signal },
  );
  return data;
}

export async function stopLiveFeed(deviceId: number) {
  await apiClient.delete(`/devices/${deviceId}/live-feed`);
}
