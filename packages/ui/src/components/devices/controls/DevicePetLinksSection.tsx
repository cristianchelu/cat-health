import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { CircleDashed, PawPrint } from 'lucide-react';
import type { GetDeviceRosterResponseDTO } from 'shared';
import { LoadError } from '@/components/ui/LoadError';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { usePets } from '@/hooks/queries/petQueries';
import { offerablePets } from '@/lib/pets';
import { PetLinkTiles, type PetLinkTile } from './PetLinkTiles';
import { closePets } from './petLinks';

interface DevicePetLinksSectionProps {
  roster: GetDeviceRosterResponseDTO;
  /** The drafted links, by the device's own pet id. */
  links: Record<string, number | null>;
  onChange: (externalId: string, petId: number | null) => void;
  disabled: boolean;
}

/**
 * A device's own pets, each linked to one of ours. What the device holds for
 * them is kept in step by the server, so it is not shown; a pet the device may
 * mistake for another says so behind its help glyph.
 */
const DevicePetLinksSection: React.FC<DevicePetLinksSectionProps> = ({
  roster,
  links,
  onChange,
  disabled,
}) => {
  const { t } = useTranslation();
  const { data: pets = [], isLoadingError } = usePets();
  if (isLoadingError) return <LoadError />;

  const petsById = new Map(pets.map((pet) => [pet.id, pet]));

  const offered = offerablePets(pets, Object.values(links));
  // A pet is linked to one of the device's pets at most, so each picker
  // leaves out the pets the others hold.
  const optionsFor = (externalId: string) => [
    { value: '', label: t('settings.pet_linking_unlinked') },
    ...offered
      .filter((pet) =>
        Object.entries(links).every(
          ([other, petId]) => other === externalId || petId !== pet.id,
        ),
      )
      .map((pet) => ({ value: String(pet.id), label: pet.name })),
  ];
  const tolerance = roster.facets.find(
    (facet) => facet.descriptor.facet === 'weight',
  )?.descriptor.match_tolerance;

  const tiles: PetLinkTile[] = roster.remote_pets.map((remote) => {
    const petId = links[remote.external_id] ?? null;
    const pet = petId === null ? undefined : petsById.get(petId);
    const close = closePets(roster, remote, petId)
      .map((id) => petsById.get(id)?.name)
      .filter((name) => name !== undefined);
    const help =
      close.length > 0 && tolerance !== undefined
        ? {
            label: t('devices.pet_links.close_aria', { name: remote.name }),
            body: t('devices.pet_links.close', {
              name: pet?.name ?? remote.name,
              others: close.join(', '),
              percent: Math.round(tolerance * 100),
            }),
          }
        : undefined;
    return {
      id: remote.external_id,
      name: remote.name,
      avatarUrl: pet?.avatar_url,
      icon: pet ? undefined : <CircleDashed aria-hidden="true" />,
      help,
      value: petId === null ? '' : String(petId),
      options: optionsFor(remote.external_id),
      selectAriaLabel: t('devices.pet_links.select_aria', {
        name: remote.name,
      }),
    };
  });

  return (
    <>
      <SectionHeader size="compact" icon={<PawPrint aria-hidden="true" />}>
        {t('devices.pet_links.title')}
      </SectionHeader>
      <PetLinkTiles
        tiles={tiles}
        onChange={(externalId, value) =>
          onChange(externalId, value === '' ? null : Number(value))
        }
        disabled={disabled}
      />
    </>
  );
};

export { DevicePetLinksSection, type DevicePetLinksSectionProps };
