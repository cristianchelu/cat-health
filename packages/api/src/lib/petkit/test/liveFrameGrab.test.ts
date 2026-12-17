import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  grabLiveJpeg,
  type LiveFramePeer,
  type LiveFrameSessionHandle,
} from '../streaming/liveFrameGrab.ts';

function jpegBuffer(): Buffer {
  // Minimal JPEG SOI/EOI markers — enough for Buffer identity checks.
  return Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
}

function createPeer(overrides?: Partial<LiveFramePeer>): LiveFramePeer {
  return {
    createOffer: async () => 'v=0\r\noffer',
    applyAnswer: async () => {},
    waitForJpeg: async () => jpegBuffer(),
    close: async () => {},
    ...overrides,
  };
}

describe('grabLiveJpeg', () => {
  it('returns the JPEG the answered peer yields, and closes both ends', async () => {
    const jpeg = jpegBuffer();
    const answers: string[] = [];
    const closed: string[] = [];

    const result = await grabLiveJpeg({
      openSession: async () => ({
        sessionId: 'sess-1',
        iceServers: [{ urls: 'stun:example' }],
        exchangeSignal: async () => 'v=0\r\nanswer',
        stop: async () => {
          closed.push('stop');
        },
      }),
      createPeer: () =>
        createPeer({
          applyAnswer: async (answerSdp) => {
            answers.push(answerSdp);
          },
          waitForJpeg: async () => jpeg,
          close: async () => {
            closed.push('close');
          },
        }),
    });

    assert.equal(result, jpeg);
    assert.deepEqual(answers, ['v=0\r\nanswer']);
    assert.deepEqual(closed.sort(), ['close', 'stop']);
  });

  it('returns null when the session cannot be opened', async () => {
    let peerCreated = false;
    const result = await grabLiveJpeg({
      openSession: async () => null,
      createPeer: () => {
        peerCreated = true;
        return createPeer();
      },
    });

    assert.equal(result, null);
    assert.equal(peerCreated, false);
  });

  it('returns null and still stops when signaling fails', async () => {
    const events: string[] = [];
    const session: LiveFrameSessionHandle = {
      sessionId: 'sess-2',
      iceServers: [],
      exchangeSignal: async () => null,
      stop: async () => {
        events.push('stop');
      },
    };

    const result = await grabLiveJpeg({
      openSession: async () => session,
      createPeer: () =>
        createPeer({
          close: async () => {
            events.push('close');
          },
        }),
    });

    assert.equal(result, null);
    assert.deepEqual(events.sort(), ['close', 'stop']);
  });

  it('returns null when the peer throws, after cleanup', async () => {
    const events: string[] = [];
    const session: LiveFrameSessionHandle = {
      sessionId: 'sess-3',
      iceServers: [],
      exchangeSignal: async () => 'answer',
      stop: async () => {
        events.push('stop');
      },
    };

    const result = await grabLiveJpeg({
      openSession: async () => session,
      createPeer: () =>
        createPeer({
          applyAnswer: async () => {
            throw new Error('boom');
          },
          close: async () => {
            events.push('close');
          },
        }),
    });

    assert.equal(result, null);
    assert.deepEqual(events.sort(), ['close', 'stop']);
  });
});
