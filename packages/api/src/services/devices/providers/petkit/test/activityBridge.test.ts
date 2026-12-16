import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { EventBus } from '../../../EventBus.ts';
import { ActivityBridge } from '../ActivityBridge.ts';

/** A bridge on its own bus, and the activity topics it published, in order. */
function recordingBridge() {
  const eventBus = new EventBus();
  const topics: string[] = [];
  eventBus.subscribe('device.activity.start', () => topics.push('start'));
  eventBus.subscribe('device.activity.end', () => topics.push('end'));
  return { bridge: new ActivityBridge(eventBus), topics };
}

describe('ActivityBridge', () => {
  it('publishes one litter activity start while the box stays occupied', () => {
    const { bridge, topics } = recordingBridge();
    const petInTime = Date.now();

    bridge.updateLitterState(10, { petInTime: 0 });
    bridge.updateLitterState(10, { petInTime });
    bridge.updateLitterState(10, { petInTime });

    assert.deepEqual(topics, ['start']);
  });

  it('publishes a litter activity end once the box empties', () => {
    const { bridge, topics } = recordingBridge();
    const petInTime = Date.now();
    bridge.updateLitterState(10, { petInTime });

    bridge.updateLitterState(10, { petInTime: 0 });

    assert.deepEqual(topics, ['start', 'end']);
  });

  it('falls back to workState.petInTime for litter occupancy', () => {
    const eventBus = new EventBus();
    const bridge = new ActivityBridge(eventBus);
    let started = false;

    eventBus.subscribe('device.activity.start', () => {
      started = true;
    });

    bridge.updateLitterState(11, {
      petInTime: 0,
      workState: { petInTime: 1_718_870_399_000 },
    });

    assert.equal(started, true);
  });

  it('publishes one feeder activity start while a pet keeps eating', () => {
    const { bridge, topics } = recordingBridge();

    bridge.updateFeederState(20, { eating: 0, feeding: 0 });
    bridge.updateFeederState(20, { eating: 1, feeding: 0 });
    bridge.updateFeederState(20, { eating: 1, feeding: 0 });

    assert.deepEqual(topics, ['start']);
  });

  it('publishes a feeder activity end once the pet stops eating', () => {
    const { bridge, topics } = recordingBridge();
    bridge.updateFeederState(20, { eating: 1, feeding: 0 });

    bridge.updateFeederState(20, { eating: 0, feeding: 0 });

    assert.deepEqual(topics, ['start', 'end']);
  });

  it('treats feeding=1 as active when eating stays 0', () => {
    const eventBus = new EventBus();
    const bridge = new ActivityBridge(eventBus);
    let started = false;

    eventBus.subscribe('device.activity.start', () => {
      started = true;
    });

    bridge.updateFeederState(21, { eating: 0, feeding: 1 });
    assert.equal(started, true);
  });

  it('uses pet_in_time (epoch seconds) as the litter start timestamp', () => {
    const eventBus = new EventBus();
    const bridge = new ActivityBridge(eventBus);
    const timestamps: Date[] = [];

    eventBus.subscribe<{ deviceId: number; timestamp: Date }>(
      'device.activity.start',
      (event) => {
        timestamps.push(event.timestamp);
      },
    );

    const petInTimeSeconds = 1_721_459_905;
    bridge.updateLitterState(12, { petInTime: 0 });
    bridge.updateLitterState(12, { petInTime: petInTimeSeconds });

    assert.deepEqual(
      timestamps.map((timestamp) => timestamp.getTime()),
      [petInTimeSeconds * 1000],
    );
  });

  it('force-ends a stale session that missed its end transition', () => {
    const eventBus = new EventBus();
    const bridge = new ActivityBridge(eventBus);
    const events: string[] = [];

    eventBus.subscribe('device.activity.start', () => events.push('start'));
    eventBus.subscribe('device.activity.end', () => events.push('end'));

    // Session starts ~30 min ago and never observes an empty transition.
    const staleSeconds = Math.floor(Date.now() / 1000) - 30 * 60;
    bridge.updateLitterState(13, { petInTime: 0 });
    bridge.updateLitterState(13, { petInTime: staleSeconds });
    // Still occupied — the watchdog (>20 min) must force-close the session.
    bridge.updateLitterState(13, { petInTime: staleSeconds });

    assert.deepEqual(events, ['start', 'end']);
  });
});
