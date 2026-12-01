import * as React from 'react';
import { DashboardTile } from '@/components/layout/DashboardTile';
import { ResponsiveTileGrid } from '@/components/layout/ResponsiveTileGrid';
import Avatar from '@/components/ui/Avatar';
import { FormSection, FormSections, FormTile } from '@/components/ui/form';
import { Switch } from '@/components/ui/Switch';
import { cn } from '@/lib/utils';
import './PublishingSelectionView.css';

/** The hue a tile's glyph is drawn in; each is a rule in the stylesheet. */
type PublishingTileAccent =
  | 'presence'
  | 'weight'
  | 'litterbox'
  | 'water'
  | 'food'
  | 'neutral';

interface PublishingTile {
  id: string;
  glyph: React.ReactNode;
  accent: PublishingTileAccent;
  name: string;
  /** A second line: what a device is, or what an unavailable group is missing. */
  note?: string;
  published: boolean;
  /** False while there is nothing to publish; the switch is locked off. */
  available: boolean;
  switchLabel: string;
  onPublishedChange: (published: boolean) => void;
}

interface PublishingPetSection {
  id: number;
  name: string;
  avatarUrl?: string;
  tiles: PublishingTile[];
}

interface PublishingSelectionViewProps {
  pets: PublishingPetSection[];
  devicesTitle: string;
  devices: PublishingTile[];
}

/** Two tiles across the narrow page measure, one on a phone. */
const TILE_MIN_COLUMN_PX = 256;

const PublishingTiles: React.FC<{ tiles: PublishingTile[] }> = ({ tiles }) => {
  const idBase = React.useId();
  return (
    <ResponsiveTileGrid minColumnPx={TILE_MIN_COLUMN_PX}>
      {tiles.map((tile) => {
        const switchId = `${idBase}-${tile.id}`;
        return (
          <DashboardTile key={tile.id}>
            <FormTile
              htmlFor={switchId}
              label={
                <span
                  className={cn(
                    'publishing-tile-label',
                    !tile.available && 'is-unavailable',
                  )}
                >
                  <span
                    className={cn('publishing-tile-glyph', tile.accent)}
                    aria-hidden="true"
                  >
                    {tile.glyph}
                  </span>
                  <span className="publishing-tile-text">
                    <span className="publishing-tile-name">{tile.name}</span>
                    {tile.note ? (
                      <span className="publishing-tile-note">{tile.note}</span>
                    ) : null}
                  </span>
                </span>
              }
            >
              <Switch
                id={switchId}
                checked={tile.published}
                onCheckedChange={tile.onPublishedChange}
                aria-label={tile.switchLabel}
                disabled={!tile.available}
              />
            </FormTile>
          </DashboardTile>
        );
      })}
    </ResponsiveTileGrid>
  );
};

/**
 * What an account publishes, as switches: a section of fact groups per pet,
 * then the devices.
 */
const PublishingSelectionView: React.FC<PublishingSelectionViewProps> = ({
  pets,
  devicesTitle,
  devices,
}) => (
  <FormSections className="publishing-selection-view">
    {pets.map((pet) => (
      <FormSection
        key={pet.id}
        title={pet.name}
        icon={<Avatar src={pet.avatarUrl} alt="" size="sm" />}
      >
        <PublishingTiles tiles={pet.tiles} />
      </FormSection>
    ))}
    {devices.length > 0 ? (
      <FormSection title={devicesTitle}>
        <PublishingTiles tiles={devices} />
      </FormSection>
    ) : null}
  </FormSections>
);

export {
  PublishingSelectionView,
  type PublishingPetSection,
  type PublishingSelectionViewProps,
  type PublishingTile,
  type PublishingTileAccent,
};
