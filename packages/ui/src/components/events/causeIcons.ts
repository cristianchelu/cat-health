import { Bot, CloudDrizzle, Cog, PawPrint, User } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { EventCauseDTO } from 'shared';

/** The glyph for each non-pet cause, on the timeline chip and in the picker. */
export const CAUSE_ICONS: Record<
  Exclude<EventCauseDTO, 'unknown' | 'pet'>,
  LucideIcon
> = {
  robot_vacuum: Bot,
  human: User,
  device: Cog,
  other_animal: PawPrint,
  environment: CloudDrizzle,
};
