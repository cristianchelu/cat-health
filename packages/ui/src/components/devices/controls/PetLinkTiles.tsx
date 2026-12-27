import * as React from 'react';
import { DashboardTile } from '@/components/layout/DashboardTile';
import { ResponsiveTileGrid } from '@/components/layout/ResponsiveTileGrid';
import { Select } from '@/components/ui/form';
import { PetTile, type PetTileHelp } from './PetTile';
import './PetLinkTiles.css';

export interface PetLinkTile {
  /** The device's own id for the pet. */
  id: string;
  name: string;
  /** The linked pet's photo. */
  avatarUrl?: string;
  /** Drawn in the avatar's place when there is no photo. */
  icon?: React.ReactNode;
  help?: PetTileHelp;
  /** The linked pet's id, as the picker's value; '' for none. */
  value: string;
  options: { value: string; label: string }[];
  selectAriaLabel: string;
}

interface PetLinkTilesProps {
  tiles: PetLinkTile[];
  onChange: (id: string, value: string) => void;
  disabled?: boolean;
}

/**
 * The pets a device or account knows, each a `PetTile` with a picker of ours.
 * The picker needs more room than a switch, so the tiles sit two to a row.
 */
const PetLinkTiles: React.FC<PetLinkTilesProps> = ({
  tiles,
  onChange,
  disabled,
}) => {
  const idBase = React.useId();
  return (
    <ResponsiveTileGrid className="pet-link-tiles" minColumnPx={340}>
      {tiles.map((tile) => {
        const selectId = `${idBase}-${tile.id}`;
        return (
          <DashboardTile key={tile.id} maxWidthPx={640}>
            <PetTile
              name={tile.name}
              avatarUrl={tile.avatarUrl}
              icon={tile.icon}
              help={tile.help}
              htmlFor={selectId}
            >
              <Select
                id={selectId}
                className="pet-link-select"
                value={tile.value}
                onChange={(event) => onChange(tile.id, event.target.value)}
                options={tile.options}
                aria-label={tile.selectAriaLabel}
                disabled={disabled}
              />
            </PetTile>
          </DashboardTile>
        );
      })}
    </ResponsiveTileGrid>
  );
};

export { PetLinkTiles, type PetLinkTilesProps };
