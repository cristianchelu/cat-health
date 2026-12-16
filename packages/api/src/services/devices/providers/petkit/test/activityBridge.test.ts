import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { EventBus } from '../../../EventBus.ts';
import { ActivityBridge } from '../ActivityBridge.ts';

describe('ActivityBridge', () => {
  it('publishes litter activity start/end when petInTime transitions', () => {
    const eventBus = new EventBus();
    const bridge = new ActivityBridge(eventBus);
    const events: Array<{ topic: string; deviceId: number }> = [];

    eventBus.subscribe<{ deviceId: number }>(
      'device.activity.start',
      (event) => {
        events.push({ topic: 'start', deviceId: event.deviceId });
      },
    );
    eventBus.subscribe<{ deviceId: number }>('device.activity.end', (event) => {
      events.push({ topic: 'end', deviceId: event.deviceId });
    });

    bridge.updateLitterState(10, { petInTime: 0 });
    bridge.updateLitterState(10, { petInTime: 1_718_870_399_000 });
    bridge.updateLitterState(10, { petInTime: 1_718_870_399_000 });
    bridge.updateLitterState(10, { petInTime: 0 });

    assert.deepEqual(events, [
      { topic: 'start', deviceId: 10 },
      { topic: 'end', deviceId: 10 },
    ]);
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

  it('publishes feeder activity start/end when eating transitions', () => {
    const eventBus = new EventBus();
    const bridge = new ActivityBridge(eventBus);
    const events: string[] = [];

    eventBus.subscribe('device.activity.start', () => {
      events.push('start');
    });
    eventBus.subscribe('device.activity.end', () => {
      events.push('end');
    });

    bridge.updateFeederState(20, { eating: 0, feeding: 0 });
    bridge.updateFeederState(20, { eating: 1, feeding: 0 });
    bridge.updateFeederState(20, { eating: 1, feeding: 0 });
    bridge.updateFeederState(20, { eating: 0, feeding: 0 });

    assert.deepEqual(events, ['start', 'end']);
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
