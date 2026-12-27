import * as React from 'react';
import { DashboardTile } from '@/components/layout/DashboardTile';
import { ResponsiveTileGrid } from '@/components/layout/ResponsiveTileGrid';
import { Switch } from '@/components/ui/Switch';
import { PetTile, type PetTileHelp } from './PetTile';

export interface PetToggleTile {
  id: string;
  name: string;
  /** A second line under the name, such as the provider's own name for it. */
  subtitle?: string;
  avatarUrl?: string;
  /** Drawn in the avatar's place when there is no photo. */
  icon?: React.ReactNode;
  on: boolean;
  /** Whether the switch can be flipped. */
  eligible: boolean;
  switchAriaLabel: string;
  /** What the help glyph before the switch opens, when there is one. */
  help?: PetTileHelp;
}

interface PetToggleGridProps {
  pets: PetToggleTile[];
  emptyLabel: string;
  onToggle: (id: string, on: boolean) => void;
  disabled?: boolean;
}

/** One `PetTile` per identity, with a switch. */
const PetToggleGrid: React.FC<PetToggleGridProps> = ({
  pets,
  emptyLabel,
  onToggle,
  disabled,
}) => {
  const idBase = React.useId();

  if (pets.length === 0) {
    return <p className="pet-toggle-grid-empty">{emptyLabel}</p>;
  }

  return (
    <ResponsiveTileGrid>
      {pets.map((pet) => {
        const switchId = `${idBase}-${pet.id}`;
        return (
          <DashboardTile key={pet.id}>
            <PetTile
              name={pet.name}
              subtitle={pet.subtitle}
              avatarUrl={pet.avatarUrl}
              icon={pet.icon}
              help={pet.help}
              locked={!pet.eligible}
              htmlFor={switchId}
            >
              <Switch
                id={switchId}
                checked={pet.on}
                onCheckedChange={(checked) => onToggle(pet.id, checked)}
                aria-label={pet.switchAriaLabel}
                disabled={disabled || !pet.eligible}
              />
            </PetTile>
          </DashboardTile>
        );
      })}
    </ResponsiveTileGrid>
  );
};

export { PetToggleGrid, type PetToggleGridProps };
