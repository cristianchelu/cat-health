import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  emptyEventsKey,
  NO_EVENT_FILTER,
  type EventFilter,
} from '../eventFilter.ts';

describe('what an empty event list says', () => {
  const cases: [string, Partial<EventFilter>, string][] = [
    ['its own words with no filter on', {}, 'overview.no_activity'],
    ['nothing deleted', { deleted: true }, 'event_filter.no_deleted'],
    [
      'nothing needs attention',
      { needsAttention: true },
      'event_filter.no_attention',
    ],
    [
      'only that nothing matches one kind of event',
      { eventType: 'water_intake' },
      'event_filter.no_match',
    ],
    [
      'only that nothing matches a kind of deleted event',
      { eventType: 'water_intake', deleted: true },
      'event_filter.no_match',
    ],
    [
      'only that nothing matches two switches',
      { needsAttention: true, deleted: true },
      'event_filter.no_match',
    ],
  ];

  for (const [name, filter, key] of cases) {
    it(name, () => {
      assert.equal(
        emptyEventsKey(
          { ...NO_EVENT_FILTER, ...filter },
          'overview.no_activity',
        ),
        key,
      );
    });
  }
});
