import * as React from 'react';
import type { GetDeviceRosterResponseDTO } from 'shared';
import { useDraftForm } from '@/hooks/form';
import {
  useDeviceRoster,
  useSaveDevicePetLinks,
} from '@/hooks/queries/deviceQueries';
import { usePets } from '@/hooks/queries/petQueries';
import { savedLinks, suggestLinksByName } from './petLinks';

type Links = Record<string, number | null>;

interface DevicePetLinksDraft {
  /** Undefined until the device has reported its roster. */
  roster: GetDeviceRosterResponseDTO | undefined;
  links: Links;
  setLink: (externalId: string, petId: number | null) => void;
  isDirty: boolean;
  isSaving: boolean;
  saveFailed: boolean;
  save: () => Promise<void>;
  reset: () => void;
}

/**
 * A device's pet links as a draft. A device with no links yet starts with its
 * pets matched to ours by name, unsaved, so Save confirms them.
 */
export function useDevicePetLinksDraft(
  deviceId: number,
  enabled: boolean,
): DevicePetLinksDraft {
  const { data: roster } = useDeviceRoster(deviceId, enabled);
  const { data: pets } = usePets();
  const saveLinks = useSaveDevicePetLinks(deviceId);

  const baseline = React.useMemo(
    () => savedLinks(roster?.remote_pets ?? []),
    [roster],
  );
  const suggested = React.useMemo(
    () => suggestLinksByName(roster?.remote_pets ?? [], pets ?? []),
    [roster, pets],
  );
  const { draft, patchDraft, isDirty, commit, reset } = useDraftForm(baseline, {
    baselineKey: JSON.stringify(baseline),
  });

  // Suggestions are edits, not the saved state: offered once the pets they
  // match against have loaded, and gone with Cancel.
  const offeredFor = React.useRef<string | null>(null);
  React.useEffect(() => {
    const key = JSON.stringify(suggested);
    if (Object.keys(suggested).length === 0 || offeredFor.current === key) {
      return;
    }
    offeredFor.current = key;
    patchDraft(suggested);
  }, [suggested, patchDraft]);

  const save = async () => {
    await saveLinks.mutateAsync(
      Object.entries(draft)
        .filter((entry): entry is [string, number] => entry[1] !== null)
        .map(([external_pet_id, pet_id]) => ({ external_pet_id, pet_id })),
    );
    commit();
  };

  return {
    roster,
    links: draft,
    setLink: (externalId, petId) => patchDraft({ [externalId]: petId }),
    isDirty,
    isSaving: saveLinks.isPending,
    saveFailed: saveLinks.isError,
    save,
    reset,
  };
}
