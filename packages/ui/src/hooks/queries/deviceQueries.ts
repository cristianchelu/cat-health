import {
  getDevice,
  getDeviceEvents,
  getDeviceAnnotationEvents,
  getDevices,
  getDevicePreviews,
  getProviders,
  getProviderAccounts,
  getProviderAccount,
  createProviderAccount,
  updateProviderAccount,
  reloadProviderAccount,
  discoverDevices,
  getRemotePets,
  getAccountPublishing,
  clearAccountPublishing,
  addDevice,
  updateDevice,
  linkDeviceCamera,
  updateDeviceCameraConfig,
  unlinkDeviceCamera,
  linkDeviceRecognition,
  updateDeviceRecognitionConfig,
  unlinkDeviceRecognition,
  patchDeviceSettings,
  getDeviceRoster,
  putDevicePetLinks,
  runDeviceAction,
  runProcedureStep,
} from '@/api/devices';
import { deleteEvent, updateEvent } from '@/api/pets';
import * as React from 'react';
import {
  useMutation,
  useQuery,
  useQueryClient,
  keepPreviousData,
} from '@tanstack/react-query';
import type {
  PatchEventRequestDTO,
  PostProviderAccountRequestDTO,
  PatchProviderAccountRequestDTO,
  PostDeviceRequestDTO,
  PatchDeviceRequestDTO,
  PutDeviceCameraRequestDTO,
  PutDeviceRecognitionRequestDTO,
  PatchDeviceRecognitionRequestDTO,
  PatchDeviceCameraRequestDTO,
  GetEventsResponseDTO,
  PatchDeviceSettingsRequestDTO,
  RunDeviceActionRequestDTO,
  RunProcedureStepRequestDTO,
  PutDevicePetLinksBodyDTO,
} from 'shared';
import { accountHealthPollMs } from '@/lib/accountHealth';

export function useDevices() {
  return useQuery({
    queryKey: ['devices'],
    queryFn: () => getDevices(),
  });
}

/**
 * Layout + atlas URL for device-card sprites. Polling the layout does not
 * start camera fetches — the idle poller already does that.
 *
 * Each generation is fetched into a blob URL and decoded before the CSS
 * background swaps. Chrome will not reuse an `Image.decode()` of the HTTP
 * URL for `background-image`, so a generation bump would otherwise refetch
 * and flash empty tiles.
 */
export function useCameraPreviewAtlas(enabled: boolean) {
  const { data: layout } = useQuery({
    queryKey: ['devicePreviews'],
    queryFn: getDevicePreviews,
    enabled,
    refetchInterval: 1000,
    placeholderData: keepPreviousData,
  });

  const [sheet, setSheet] = React.useState<PreviewAtlasSheet | undefined>();
  const sheetRef = React.useRef(sheet);
  const layoutRef = React.useRef(layout);
  React.useEffect(() => {
    layoutRef.current = layout;
  });
  const blobsRef = React.useRef<string[]>([]);
  const imagesRef = React.useRef<HTMLImageElement[]>([]);

  const retainDecoded = React.useCallback(
    (url: string, image: HTMLImageElement) => {
      blobsRef.current.push(url);
      imagesRef.current.push(image);
      while (blobsRef.current.length > 2) {
        const stale = blobsRef.current.shift();
        imagesRef.current.shift();
        if (stale) URL.revokeObjectURL(stale);
      }
    },
    [],
  );

  const revokeAllBlobs = React.useCallback(() => {
    for (const url of blobsRef.current) URL.revokeObjectURL(url);
    blobsRef.current = [];
    imagesRef.current = [];
  }, []);

  React.useEffect(() => () => revokeAllBlobs(), [revokeAllBlobs]);

  React.useEffect(() => {
    const nextLayout = layoutRef.current;
    if (!enabled || !nextLayout) return;
    if (nextLayout.devices.length === 0) {
      revokeAllBlobs();
      sheetRef.current = undefined;
      setSheet(undefined);
      return;
    }
    if (sheetRef.current?.generation === nextLayout.generation) return;

    const atlasUrl = previewAtlasUrl(nextLayout.generation);
    let cancelled = false;
    void decodePreviewAtlas(atlasUrl).then(
      ({ objectUrl, image }) => {
        if (cancelled) {
          URL.revokeObjectURL(objectUrl);
          return;
        }
        retainDecoded(objectUrl, image);
        const next: PreviewAtlasSheet = {
          generation: nextLayout.generation,
          atlasUrl: objectUrl,
          width: nextLayout.width,
          height: nextLayout.height,
          cell_size: nextLayout.cell_size,
          devices: nextLayout.devices,
        };
        sheetRef.current = next;
        setSheet(next);
      },
      () => {
        /* Keep the last good sheet; a failed fetch must not blank the tiles. */
      },
    );

    return () => {
      cancelled = true;
    };
  }, [enabled, layout?.generation, retainDecoded, revokeAllBlobs]);

  const cells = React.useMemo(() => {
    const map = new Map<number, { x: number; y: number }>();
    for (const cell of sheet?.devices ?? []) {
      map.set(cell.id, { x: cell.x, y: cell.y });
    }
    return map;
  }, [sheet]);

  return {
    layout: sheet,
    cells,
    atlasUrl: sheet?.atlasUrl,
  };
}

type PreviewAtlasSheet = {
  generation: number;
  atlasUrl: string;
  width: number;
  height: number;
  cell_size: number;
  devices: { id: number; x: number; y: number }[];
};

function previewAtlasUrl(generation: number): string {
  return `api/devices/previews/atlas?g=${generation}`;
}

async function decodePreviewAtlas(
  url: string,
): Promise<{ objectUrl: string; image: HTMLImageElement }> {
  const href = new URL(url, document.baseURI).href;
  const response = await fetch(href, { credentials: 'same-origin' });
  if (!response.ok) {
    throw new Error('Failed to load preview atlas');
  }
  const objectUrl = URL.createObjectURL(await response.blob());
  const image = new Image();
  image.src = objectUrl;
  try {
    if (typeof image.decode === 'function') {
      await image.decode();
    } else {
      await new Promise<void>((resolve, reject) => {
        image.onload = () => resolve();
        image.onerror = () => reject(new Error('Failed to load preview atlas'));
      });
    }
  } catch (error) {
    URL.revokeObjectURL(objectUrl);
    throw error;
  }
  return { objectUrl, image };
}

export type UseDeviceOptions = {
  /** Set to false to disable polling (e.g. on edit form). Default 1000ms for live overview. */
  refetchInterval?: number | false;
};

export function useDevice(
  deviceId: number,
  enabled: boolean,
  options?: UseDeviceOptions,
) {
  return useQuery({
    queryKey: ['device', deviceId],
    queryFn: () => getDevice(deviceId),
    enabled,
    refetchInterval:
      options?.refetchInterval === false
        ? false
        : (options?.refetchInterval ?? 1000),
  });
}

export function useDeviceEvents(
  deviceId: number,
  startTime: string,
  endTime: string,
  enabled: boolean,
) {
  return useQuery<GetEventsResponseDTO>({
    queryKey: ['deviceEvents', deviceId, startTime, endTime],
    queryFn: () => {
      return getDeviceEvents(deviceId, startTime, endTime);
    },
    enabled,
    placeholderData: keepPreviousData,
  });
}

export function useDeleteEvent(deviceId: number, currentDate: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (eventId: number) => deleteEvent(eventId),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ['deviceEvents', deviceId, currentDate],
      });
    },
  });
}

export function useUpdateEvent(deviceId: number, currentDate: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      eventId,
      data,
    }: {
      eventId: number;
      data: PatchEventRequestDTO;
    }) => updateEvent(eventId, data),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ['deviceEvents', deviceId, currentDate],
      });
    },
  });
}

export function useDeviceAnnotationEvents(
  deviceId: number,
  opts: { limit?: number; offset?: number; human_reviewed?: boolean } = {},
) {
  return useQuery({
    queryKey: ['deviceAnnotationEvents', deviceId, opts],
    queryFn: () => getDeviceAnnotationEvents(deviceId, opts),
    placeholderData: keepPreviousData,
  });
}

// --- Providers ---

export function useProviders() {
  return useQuery({
    queryKey: ['providers'],
    queryFn: () => getProviders(),
  });
}

export function useProviderAccounts() {
  return useQuery({
    queryKey: ['providerAccounts'],
    queryFn: () => getProviderAccounts(),
    // The soonest any account will move on its own.
    refetchInterval: (query) => {
      const intervals = (query.state.data ?? [])
        .map((account) => accountHealthPollMs(account.health))
        .filter((ms) => ms !== false);
      return intervals.length > 0 ? Math.min(...intervals) : false;
    },
  });
}

export function useProviderAccount(accountId: number, enabled: boolean) {
  return useQuery({
    queryKey: ['providerAccount', accountId],
    queryFn: () => getProviderAccount(accountId),
    enabled,
    refetchInterval: (query) => accountHealthPollMs(query.state.data?.health),
  });
}

/** Start the account again now, skipping any backoff it is waiting out. */
export function useReloadProviderAccount(accountId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => reloadProviderAccount(accountId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['providerAccounts'] });
      queryClient.invalidateQueries({
        queryKey: ['providerAccount', accountId],
      });
      queryClient.invalidateQueries({ queryKey: ['devices'] });
    },
  });
}

export function useCreateProviderAccount() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: PostProviderAccountRequestDTO) =>
      createProviderAccount(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['providerAccounts'] });
    },
  });
}

export function useUpdateProviderAccount(accountId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: PatchProviderAccountRequestDTO) =>
      updateProviderAccount(accountId, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['providerAccounts'] });
      queryClient.invalidateQueries({
        queryKey: ['providerAccount', accountId],
      });
      // Device rows mirror `account_enabled`, which decides whether they appear
      // on the roster, so they go stale the moment the account is patched.
      queryClient.invalidateQueries({ queryKey: ['devices'] });
    },
  });
}

export function useRemotePets(accountId: number, enabled: boolean) {
  return useQuery({
    queryKey: ['remotePets', accountId],
    queryFn: () => getRemotePets(accountId),
    enabled: enabled && accountId > 0,
  });
}

/** Everything the account could publish, before its selection is applied. */
export function useAccountPublishing(accountId: number) {
  return useQuery({
    queryKey: ['accountPublishing', accountId],
    queryFn: () => getAccountPublishing(accountId),
    enabled: accountId > 0,
  });
}

/** Withdraws everything the account announced at its destination. */
export function useClearAccountPublishing(accountId: number) {
  return useMutation({
    mutationFn: () => clearAccountPublishing(accountId),
  });
}

export function useDiscoverDevices(
  accountId: number | null,
  options?: { enabled?: boolean },
) {
  return useQuery({
    queryKey: ['discoveredDevices', accountId],
    queryFn: () =>
      accountId ? discoverDevices(accountId) : Promise.resolve([]),
    enabled: !!accountId && options?.enabled !== false,
  });
}

export function useAddDevice() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: PostDeviceRequestDTO) => addDevice(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['devices'] });
    },
  });
}

export function useUpdateDevice(deviceId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: PatchDeviceRequestDTO) => updateDevice(deviceId, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['device', deviceId] });
      queryClient.invalidateQueries({ queryKey: ['devices'] });
    },
  });
}

/**
 * Write device settings. Refetches the device whether the write landed or
 * not, so the controls show what the device reports now, pending markers and
 * failures included. The refetch is returned so a caller's own `onSettled`
 * runs once the new reading is in, not before.
 */
export function useApplyDeviceSettings(deviceId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (patch: PatchDeviceSettingsRequestDTO) =>
      patchDeviceSettings(deviceId, patch),
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: ['device', deviceId] }),
  });
}

export function useDeviceRoster(deviceId: number, enabled: boolean) {
  return useQuery({
    queryKey: ['deviceRoster', deviceId],
    queryFn: () => getDeviceRoster(deviceId),
    enabled: enabled && deviceId > 0,
  });
}

export function useSaveDevicePetLinks(deviceId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (links: PutDevicePetLinksBodyDTO) =>
      putDevicePetLinks(deviceId, links),
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: ['deviceRoster', deviceId] }),
  });
}

export function useRunDeviceAction(deviceId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      key,
      args,
    }: {
      key: string;
      args?: RunDeviceActionRequestDTO;
    }) => runDeviceAction(deviceId, key, args),
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: ['device', deviceId] }),
  });
}

export function useRunProcedureStep(deviceId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      key,
      step,
      inputs,
    }: {
      key: string;
      step: string;
      inputs?: RunProcedureStepRequestDTO;
    }) => runProcedureStep(deviceId, key, step, inputs),
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: ['device', deviceId] }),
  });
}

export function useLinkDeviceCamera(deviceId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: PutDeviceCameraRequestDTO) =>
      linkDeviceCamera(deviceId, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['device', deviceId] });
      queryClient.invalidateQueries({ queryKey: ['devices'] });
    },
  });
}

export function useUpdateDeviceCameraConfig(deviceId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: PatchDeviceCameraRequestDTO) =>
      updateDeviceCameraConfig(deviceId, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['device', deviceId] });
      queryClient.invalidateQueries({ queryKey: ['devices'] });
    },
  });
}

export function useLinkDeviceRecognition(deviceId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: PutDeviceRecognitionRequestDTO) =>
      linkDeviceRecognition(deviceId, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['device', deviceId] });
      queryClient.invalidateQueries({ queryKey: ['devices'] });
    },
  });
}

export function useUpdateDeviceRecognitionConfig(deviceId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: PatchDeviceRecognitionRequestDTO) =>
      updateDeviceRecognitionConfig(deviceId, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['device', deviceId] });
      queryClient.invalidateQueries({ queryKey: ['devices'] });
    },
  });
}

export function useUnlinkDeviceRecognition(deviceId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => unlinkDeviceRecognition(deviceId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['device', deviceId] });
      queryClient.invalidateQueries({ queryKey: ['devices'] });
    },
  });
}

export function useUnlinkDeviceCamera(deviceId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => unlinkDeviceCamera(deviceId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['device', deviceId] });
      queryClient.invalidateQueries({ queryKey: ['devices'] });
    },
  });
}
