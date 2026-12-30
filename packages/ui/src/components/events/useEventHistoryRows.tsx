import * as React from 'react';
import { useTranslation } from 'react-i18next';
import {
  Calculator,
  Cat,
  Cctv,
  Cog,
  Pencil,
  Sparkles,
  Weight,
} from 'lucide-react';
import {
  LOOKUP_FAILURE,
  type EventHistoryFact,
  type EventHistoryFactsDTO,
  type EventHistoryLineDTO,
  type GetEventListItemDTO,
} from 'shared';

import { getDeviceIcon } from '@/components/icons/deviceIcons';
import { useFormatters } from '@/hooks/context/useRegionalPreferences';
import { useDevices } from '@/hooks/queries/deviceQueries';
import { useFoods } from '@/hooks/queries/foodQueries';
import { usePets } from '@/hooks/queries/petQueries';
import { causeLabelKey, sourceLabelKey } from '@/lib/eventAttribution';
import { ELIMINATION_LABEL_KEYS, EVENT_TITLE_KEYS } from '@/lib/eventLabels';
import type { TranslationKey } from '@/lib/translationKey';
import { formatCalendarDate } from '@/lib/utils';
import type { EventHistoryRowProps } from './EventHistoryTimeline';
import { historyRow } from './eventHistoryModel';
import { BROWSE_REUSE_MS } from './useEventDetail';
import { gramsToKgDisplay } from './useLitterboxWeightEdit';

/** How each source is drawn. A device we know brings its own name and icon. */
const SPEAKERS: Record<
  EventHistoryLineDTO['source'],
  { icon: React.ReactNode; color: string; label: TranslationKey }
> = {
  person: {
    icon: <Pencil />,
    color: 'var(--color-secondary)',
    label: 'event_details.author_you',
  },
  recognizer: {
    icon: <Sparkles />,
    color: 'var(--color-primary)',
    label: sourceLabelKey('recognizer'),
  },
  server: {
    icon: <Calculator />,
    color: 'var(--color-text)',
    label: 'event_history.speaker_server',
  },
  device: {
    icon: <Cog />,
    color: 'var(--color-text)',
    label: causeLabelKey('device'),
  },
  camera: {
    icon: <Cctv />,
    color: 'var(--color-text)',
    label: causeLabelKey('device'),
  },
};

const FACT_ICONS: Partial<Record<EventHistoryFact, React.ReactNode>> = {
  who: <Cat aria-hidden />,
  cat_weight_g: <Weight aria-hidden />,
};

/** The reasons with a name; any other is the error's own words. */
const REASON_KEYS = new Map<string, TranslationKey>([
  [LOOKUP_FAILURE.timeout, 'event_history.reason_timeout'],
  [LOOKUP_FAILURE.missingPhoto, 'event_history.reason_missing_photo'],
]);

type FactTexts = Record<EventHistoryFact, string | undefined>;

const mapFact = <T,>(
  value: T | undefined,
  text: (value: T) => string,
): string | undefined => (value === undefined ? undefined : text(value));

function useFactTexts(): (facts: EventHistoryFactsDTO) => FactTexts {
  const { t } = useTranslation();
  const { formatEventTime } = useFormatters();
  const { data: pets } = usePets({ staleTime: BROWSE_REUSE_MS });
  const { data: foods } = useFoods();

  const petName = (id: number) =>
    pets?.find((pet) => pet.id === id)?.name ?? t(causeLabelKey('pet'));
  const foodName = (id: number) =>
    foods?.find((food) => food.id === id)?.name ??
    t('event_details.edit_food_label');
  const whoText = ({
    pet_ids,
    caused_by,
  }: NonNullable<EventHistoryFactsDTO['who']>) => {
    if (pet_ids.length > 0) return pet_ids.map(petName).join(' / ');
    if (caused_by === 'unknown') {
      return t('event_details.fact_cat_unidentified');
    }
    return t(causeLabelKey(caused_by));
  };

  return (facts) => ({
    kind: mapFact(facts.kind, (kind) => t(EVENT_TITLE_KEYS[kind])),
    elimination_type: mapFact(facts.elimination_type, (type) =>
      t(ELIMINATION_LABEL_KEYS[type]),
    ),
    food_g: mapFact(facts.food_g, (grams) => `${grams}g`),
    water_ml: mapFact(facts.water_ml, (ml) => `${ml}ml`),
    who: mapFact(facts.who, whoText),
    food_id: mapFact(facts.food_id, (id) =>
      id === null ? t('event_details.edit_food_not_linked') : foodName(id),
    ),
    cat_weight_g: mapFact(facts.cat_weight_g, (grams) =>
      grams === null
        ? t('event_details.fact_cat_weight_removed')
        : gramsToKgDisplay(grams),
    ),
    waste_g: mapFact(facts.waste_g, (grams) => `${grams}g`),
    straining: mapFact(facts.straining, (isStraining) =>
      t(
        isStraining ? 'overview.straining' : 'event_history.value_no_straining',
      ),
    ),
    time: mapFact(facts.time, ({ timestamp, precision }) =>
      formatEventTime(new Date(timestamp), precision),
    ),
    note: mapFact(facts.note, (isWritten) =>
      t(
        isWritten
          ? 'event_history.value_note'
          : 'event_history.value_note_removed',
      ),
    ),
    reviewed: mapFact(facts.reviewed, () =>
      t('overview.check_mark_label_reviewed'),
    ),
  });
}

/** An event's history as the rows that show it, newest first. */
export function useEventHistoryRows(
  event: GetEventListItemDTO,
  lines: readonly EventHistoryLineDTO[],
): (EventHistoryRowProps & { key: string })[] {
  const { t } = useTranslation();
  const { formatTime, formatDate, timezone } = useFormatters();
  const { data: devices } = useDevices({ staleTime: BROWSE_REUSE_MS });
  const textsOf = useFactTexts();

  /** What a row says when its line gave no facts. */
  const actionTexts: Record<EventHistoryLineDTO['action'], string> = {
    first: t(EVENT_TITLE_KEYS[event.data.type]),
    answer: t('event_history.value_no_answer'),
    failed: t('event_history.value_no_answer'),
    edit: t('event_history.value_edited'),
    delete: t('event_history.value_deleted'),
  };
  const reasonText = (reason: string) => {
    const key = REASON_KEYS.get(reason);
    return key ? t(key) : reason;
  };
  const dayOf = (iso: string) => formatCalendarDate(new Date(iso), timezone);

  const toRow = (line: EventHistoryLineDTO, index: number) => {
    const { source, created_at, unused, undone, reason, model } = line;
    const speaker = SPEAKERS[source];
    const device = devices?.find(({ id }) => id === line.device_id);
    const { headline, details, replaced, isMuted } = historyRow(line);
    const said = textsOf(line.said);
    const before = textsOf(line.was);
    const was = replaced.map((fact) => before[fact]).join(' · ');

    const meta: EventHistoryRowProps['meta'] = [];
    const say = (
      key: string,
      text: string | undefined,
      icon?: React.ReactNode,
    ) => {
      if (text) meta.push({ key, text, icon });
    };
    if (undone) say('undone', t('event_history.status_undone'));
    else if (was) say('was', t('event_history.was', { value: was }));
    if (reason) say('reason', reasonText(reason));
    if (headline.some((fact) => unused.includes(fact))) {
      say('unused', t('event_history.status_unused'));
    }
    for (const fact of details) {
      const value = said[fact];
      const text = unused.includes(fact)
        ? t('event_history.value_unused', { value })
        : value;
      say(fact, text, FACT_ICONS[fact]);
    }
    // A whole model name leads with who makes it.
    say('model', model?.split('/').at(-1));
    if (created_at === null) {
      say('earlier', t('event_history.status_edited_earlier'));
    } else if (dayOf(created_at) !== dayOf(event.timestamp)) {
      say('day', formatDate(new Date(created_at)));
    }

    return {
      key: String(line.id ?? `came-${index}`),
      icon: device ? getDeviceIcon(device.type, speaker.icon) : speaker.icon,
      color: speaker.color,
      speaker: device?.name ?? t(speaker.label),
      time: created_at && formatTime(new Date(created_at)),
      value:
        headline.map((fact) => said[fact]).join(' · ') ||
        actionTexts[line.action],
      isMuted,
      meta,
    };
  };

  return lines.map(toRow).reverse();
}
