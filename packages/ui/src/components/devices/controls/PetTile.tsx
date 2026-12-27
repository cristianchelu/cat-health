import * as React from 'react';
import Avatar from '@/components/ui/Avatar';
import { FormTile } from '@/components/ui/form';
import { TileNote, type TileNoteProps } from '@/components/ui/TileNote';
import { cn } from '@/lib/utils';
import './PetTile.css';

/** What a tile's help glyph opens: a sentence, and maybe a way to act on it. */
export type PetTileHelp = Omit<TileNoteProps, 'tone' | 'className'>;

interface PetTileProps {
  name: string;
  /** The line under the name. */
  subtitle?: React.ReactNode;
  avatarUrl?: string;
  /** Drawn in the avatar's place when there is no photo. */
  icon?: React.ReactNode;
  /** What the help glyph before the control opens, when there is one. */
  help?: PetTileHelp;
  /** Dims the pet for a control that cannot be changed. */
  locked?: boolean;
  /** The control's id, so the name labels it. */
  htmlFor?: string;
  /** The control on the right: a switch, a picker. */
  children: React.ReactNode;
}

/** One pet as a form tile: avatar, name and a line on the left, a control on the right. */
const PetTile: React.FC<PetTileProps> = ({
  name,
  subtitle,
  avatarUrl,
  icon,
  help,
  locked = false,
  htmlFor,
  children,
}) => (
  <FormTile
    className={cn('pet-tile', locked && 'is-locked')}
    htmlFor={htmlFor}
    label={
      <span className="pet-tile-identity">
        <Avatar
          src={avatarUrl}
          alt=""
          size="sm"
          fallbackIcon={icon}
          className="pet-tile-avatar"
        />
        <span className="pet-tile-text">
          <span className="pet-tile-name">{name}</span>
          {subtitle ? (
            <span className="pet-tile-subtitle">{subtitle}</span>
          ) : null}
        </span>
      </span>
    }
  >
    {help ? <TileNote tone="help" {...help} /> : null}
    {children}
  </FormTile>
);

export { PetTile, type PetTileProps };
