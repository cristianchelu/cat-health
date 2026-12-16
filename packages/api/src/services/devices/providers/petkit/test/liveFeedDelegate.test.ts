import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { parseAgoraApiResponse } from '../../../../../lib/petkit/streaming/agoraApi.ts';
import { toLiveFeedSession } from '../../../../../lib/petkit/streaming/liveFeedSession.ts';
import type {
  AgoraWebSocketHandlerOptions,
  LiveFeed,
  LiveFeedSession,
  LiveFramePeer,
  PetKitCloudDevice,
} from '../../../../../lib/petkit/index.ts';
import { toWebRtcLiveFeedSessionDto } from '../liveFeedDelegate.ts';
import {
  PetKitLiveFeedSessionStore,
  type LiveFeedSignaling,
  type LiveFeedWebSocket,
} from '../liveFeedSessions.ts';
import { PetKitLiveFeedManager } from '../PetKitLiveFeedManager.ts';

function fakeLiveFeed(channelId: string): LiveFeed {
  return {
    channelId,
    appRtmUserId: 'app',
    devRtmUserId: 'dev',
    rtcToken: 'rtc',
    rtmToken: 'rtm',
    uid: 1,
  };
}

function fakeLiveFeedSession(channelId: string): LiveFeedSession {
  return {
    channelId,
    participantId: 'app',
    deviceParticipantId: 'dev',
    rtcToken: 'rtc',
    rtmToken: 'rtm',
    uid: 1,
    iceServers: [],
    gatewayAddresses: [],
    signalingAppId: 'app-id',
    apResponse: {},
  };
}

function cloudDevice(deviceId: number): PetKitCloudDevice {
  return {
    createdAt: 0,
    deviceId,
    deviceName: 'litter t5',
    deviceType: 't5',
    groupId: 1,
    type: 7,
    typeCode: 0,
    uniqueId: `t5-${deviceId}`,
  };
}

/** Signaling that is live until it is stopped. */
function fakeSignaling(): LiveFeedSignaling & { live: boolean } {
  const signaling = {
    live: true,
    startLive: async () => {
      signaling.live = true;
      return true;
    },
    stopLive: async () => {
      signaling.live = false;
    },
    updateTokens: () => {},
  };
  return signaling;
}

/** A camera-side WebSocket that is connected until it is disconnected. */
function fakeWebSocket(): LiveFeedWebSocket & { connected: boolean } {
  const webSocket = {
    connected: true,
    connectAndJoin: async () => 'v=0\r\nanswer',
    disconnect: async () => {
      webSocket.connected = false;
    },
  };
  return webSocket;
}

function flushAsync(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

function createLiveFeedManagerHarness(
  options: {
    createLiveFramePeer?: () => LiveFramePeer;
    maxConcurrentFrameGrabs?: number;
  } = {},
) {
  const capturedWsOptions: AgoraWebSocketHandlerOptions[] = [];

  const manager = new PetKitLiveFeedManager({
    getClient: async () => ({ getLiveFeed: async () => fakeLiveFeed('chan') }),
    getCloudDevice: cloudDevice,
    createLiveFramePeer: options.createLiveFramePeer,
    maxConcurrentFrameGrabs: options.maxConcurrentFrameGrabs,
    buildLiveFeedSession: async () => fakeLiveFeedSession('chan'),
    createRtmSignaling: fakeSignaling,
    createWebSocketHandler: (wsOptions) => {
      capturedWsOptions.push(wsOptions);
      return fakeWebSocket();
    },
  });

  return { manager, capturedWsOptions };
}

/**
 * A frame peer whose every grab yields a fresh JPEG one turn after it starts
 * streaming, counting how many stream at once.
 */
function countingFramePeers() {
  const streams = { open: 0, peak: 0 };
  const createPeer = (): LiveFramePeer => ({
    createOffer: async () => 'v=0\r\noffer',
    applyAnswer: async () => {},
    waitForJpeg: async () => {
      streams.open += 1;
      streams.peak = Math.max(streams.peak, streams.open);
      await flushAsync();
      streams.open -= 1;
      return Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
    },
    close: async () => {},
  });
  return { streams, createPeer };
}

function agoraSession(): LiveFeedSession {
  const agoraResponse = parseAgoraApiResponse({
    enter_ts: 1,
    opid: 1,
    response_body: [
      {
        buffer: {
          code: 0,
          flag: 4096,
          uid: 900001,
          cert: 'ticket',
          cid: 1,
          cname: 'channel-abc',
          edges_services: [{ ip: '1.2.3.4', port: 4700 }],
          detail: { '8': '900001', '4': 'pw' },
        },
      },
      {
        buffer: {
          code: 0,
          flag: 4194310,
          uid: 900001,
          cert: 'turn',
          cid: 1,
          cname: 'channel-abc',
          edges_services: [{ ip: '5.6.7.8', port: 3478 }],
          detail: { '8': '900001', '4': 'pw' },
        },
      },
    ],
  });

  const session = toLiveFeedSession(
    {
      channelId: 'channel-abc',
      appRtmUserId: 'app_900001',
      devRtmUserId: 'dev_501',
      rtcToken: 'rtc-token',
      rtmToken: 'rtm-token',
      uid: 900001,
    },
    agoraResponse,
    'test-app-id',
  );

  assert.ok(session);
  return session;
}

describe('liveFeedDelegate', () => {
  it('offers a PetKit session as a webrtc session under its id', () => {
    const dto = toWebRtcLiveFeedSessionDto('session-uuid', agoraSession());

    assert.equal(dto.mode, 'webrtc');
    assert.equal(dto.session_id, 'session-uuid');
    assert.ok(dto.ice_servers.length > 0);
  });

  it("keeps Agora's tokens and gateway reply out of the session it offers", () => {
    const dto = toWebRtcLiveFeedSessionDto('session-uuid', agoraSession());

    assert.equal('rtc_token' in dto, false);
    assert.equal('ap_response' in dto, false);
    assert.equal('signaling_app_id' in dto, false);
  });
});

describe('PetKitLiveFeedSessionStore', () => {
  it('replaces prior session when the same device starts again', () => {
    const store = new PetKitLiveFeedSessionStore();
    const signaling = fakeSignaling();

    const firstId = store.store({
      deviceId: 7,
      liveFeed: fakeLiveFeed('a'),
      session: fakeLiveFeedSession('a'),
      signaling,
    });
    const secondId = store.store({
      deviceId: 7,
      liveFeed: fakeLiveFeed('b'),
      session: fakeLiveFeedSession('b'),
      signaling,
    });

    assert.notEqual(firstId, secondId);
    assert.equal(store.get(firstId), undefined);
    assert.equal(store.get(secondId)?.session.channelId, 'b');
  });

  it("disconnects a displaced session's camera connection", () => {
    const store = new PetKitLiveFeedSessionStore();
    const webSocket = fakeWebSocket();

    store.store({
      deviceId: 7,
      liveFeed: fakeLiveFeed('a'),
      session: fakeLiveFeedSession('a'),
      signaling: fakeSignaling(),
      webSocket,
    });
    store.store({
      deviceId: 7,
      liveFeed: fakeLiveFeed('b'),
      session: fakeLiveFeedSession('b'),
      signaling: fakeSignaling(),
    });

    assert.equal(webSocket.connected, false);
  });

  it("stops a displaced session's own signaling", () => {
    const store = new PetKitLiveFeedSessionStore();
    const signaling = fakeSignaling();

    store.store({
      deviceId: 7,
      liveFeed: fakeLiveFeed('a'),
      session: fakeLiveFeedSession('a'),
      signaling,
    });
    store.store({
      deviceId: 7,
      liveFeed: fakeLiveFeed('b'),
      session: fakeLiveFeedSession('b'),
      signaling: fakeSignaling(),
    });

    assert.equal(signaling.live, false);
  });

  it('keeps signaling the replacement session shares live', () => {
    const store = new PetKitLiveFeedSessionStore();
    const signaling = fakeSignaling();

    store.store({
      deviceId: 7,
      liveFeed: fakeLiveFeed('a'),
      session: fakeLiveFeedSession('a'),
      signaling,
    });
    store.store({
      deviceId: 7,
      liveFeed: fakeLiveFeed('b'),
      session: fakeLiveFeedSession('b'),
      signaling,
    });

    assert.equal(signaling.live, true);
  });
});

describe('PetKitLiveFeedManager connection loss', () => {
  it('refuses a signal for a session whose camera-side connection was lost', async () => {
    const harness = createLiveFeedManagerHarness();
    const dto = await harness.manager.getLiveFeedSession(7);
    if (dto?.mode !== 'webrtc') assert.fail('expected webrtc session');
    const signal = { session_id: dto.session_id, offer_sdp: 'v=0\r\noffer' };
    assert.ok(await harness.manager.exchangeLiveFeedSignal(7, signal));

    const onConnectionLost = harness.capturedWsOptions[0]?.onConnectionLost;
    if (!onConnectionLost) assert.fail('expected a connection-loss handler');
    onConnectionLost();
    await flushAsync();

    assert.equal(await harness.manager.exchangeLiveFeedSignal(7, signal), null);
  });
});

describe('PetKitLiveFeedManager grabLiveFrame concurrency', () => {
  it('hands concurrent grabs on the same device one frame', async () => {
    const peers = countingFramePeers();
    const harness = createLiveFeedManagerHarness({
      createLiveFramePeer: peers.createPeer,
    });

    const [first, second] = await Promise.all([
      harness.manager.grabLiveFrame(7),
      harness.manager.grabLiveFrame(7),
    ]);

    assert.ok(first);
    assert.equal(second, first);
  });

  it('streams from no more cameras at once than the cap', async () => {
    const peers = countingFramePeers();
    const harness = createLiveFeedManagerHarness({
      maxConcurrentFrameGrabs: 2,
      createLiveFramePeer: peers.createPeer,
    });

    await Promise.all([1, 2, 3].map((id) => harness.manager.grabLiveFrame(id)));

    assert.equal(peers.streams.peak, 2);
  });

  it('serves a grab that waited for a free slot', async () => {
    const peers = countingFramePeers();
    const harness = createLiveFeedManagerHarness({
      maxConcurrentFrameGrabs: 2,
      createLiveFramePeer: peers.createPeer,
    });

    const frames = await Promise.all(
      [1, 2, 3].map((id) => harness.manager.grabLiveFrame(id)),
    );

    assert.ok(frames[2]);
  });
});
