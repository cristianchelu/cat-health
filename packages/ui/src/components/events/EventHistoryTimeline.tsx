import * as React from 'react';

import Timeline from '@/components/ui/Timeline';

export interface EventHistoryRowProps {
  /** Who said it, as a glyph. */
  icon: React.ReactNode;
  color: string;
  speaker: string;
  time: string | null;
  value: string;
  /** Not what the event shows. */
  isMuted: boolean;
  meta: { key: string; icon?: React.ReactNode; text: string }[];
}

const iconColor = (
  color: string,
): React.CSSProperties & Record<'--timeline-icon-color', string> => ({
  '--timeline-icon-color': color,
});

const EventHistoryRow: React.FC<EventHistoryRowProps> = ({
  icon,
  color,
  speaker,
  time,
  value,
  isMuted,
  meta,
}) => (
  <Timeline.Item style={isMuted ? undefined : iconColor(color)}>
    <Timeline.Icon aria-hidden>{icon}</Timeline.Icon>
    <Timeline.Content>
      <Timeline.Header>
        <Timeline.Timestamp>{time}</Timeline.Timestamp>
        <Timeline.Value variant={isMuted ? 'muted' : 'default'}>
          {value}
        </Timeline.Value>
        <Timeline.TitleGroup>
          <Timeline.Title>{speaker}</Timeline.Title>
        </Timeline.TitleGroup>
      </Timeline.Header>
      <Timeline.Meta>
        {meta.map((item) => (
          <Timeline.MetaItem key={item.key}>
            {item.icon}
            {item.text}
          </Timeline.MetaItem>
        ))}
      </Timeline.Meta>
    </Timeline.Content>
  </Timeline.Item>
);

/** What was said and done about an event, a row per line. */
const EventHistoryTimeline: React.FC<{
  rows: (EventHistoryRowProps & { key: string })[];
}> = ({ rows }) => (
  <Timeline flush>
    {rows.map(({ key, ...row }) => (
      <EventHistoryRow key={key} {...row} />
    ))}
  </Timeline>
);

export default EventHistoryTimeline;
