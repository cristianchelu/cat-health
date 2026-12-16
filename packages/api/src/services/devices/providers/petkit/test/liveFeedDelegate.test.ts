import assert from 'node:assert/strict';
import { describe, it, mock } from 'node:test';

import { parseAgoraApiResponse } from '../../../../../lib/petkit/streaming/agoraApi.ts';
import { toLiveFeedSession } from '../../../../../lib/petkit/streaming/liveFeedSession.ts';
import { isHlsLiveFeedSession, isWebRtcLiveFeedSession } from 'shared';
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

/** Signaling that only records being stopped. */
function stoppableSignaling(stopLive: () => Promise<void>): LiveFeedSignaling {
  return { startLive: async () => true, stopLive, updateTokens: () => {} };
}

/** A WebSocket that only records being disconnected. */
function disconnectableWebSocket(
  disconnect: () => Promise<void>,
): LiveFeedWebSocket {
  return { connectAndJoin: async () => null, disconnect };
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
  const getLiveFeed = mock.fn(async () => fakeLiveFeed('chan'));
  const startLive = mock.fn(async () => true);
  const stopLive = mock.fn(async () => {});
  const updateTokens = mock.fn(() => {});
  const wsDisconnect = mock.fn(async () => {});
  const capturedWsOptions: AgoraWebSocketHandlerOptions[] = [];

  const manager = new PetKitLiveFeedManager({
    getClient: async () => ({ getLiveFeed }),
    getCloudDevice: cloudDevice,
    createLiveFramePeer: options.createLiveFramePeer,
    maxConcurrentFrameGrabs: options.maxConcurrentFrameGrabs,
    buildLiveFeedSession: async () => fakeLiveFeedSession('chan'),
    createRtmSignaling: () => ({ startLive, stopLive, updateTokens }),
    createWebSocketHandler: (wsOptions) => {
      capturedWsOptions.push(wsOptions);
      return {
        connectAndJoin: async () => 'v=0\r\nanswer',
        disconnect: wsDisconnect,
      };
    },
  });

  return {
    manager,
    getLiveFeed,
    startLive,
    stopLive,
    wsDisconnect,
    capturedWsOptions,
  };
}

describe('liveFeedDelegate', () => {
  it('maps internal PetKit session to branded webrtc DTO without Agora fields', () => {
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

    const dto = toWebRtcLiveFeedSessionDto('session-uuid', session);
    assert.equal(dto.mode, 'webrtc');
    assert.equal(dto.session_id, 'session-uuid');
    assert.ok(dto.ice_servers.length > 0);
    assert.ok(isWebRtcLiveFeedSession(dto));
    assert.equal('rtc_token' in dto, false);
    assert.equal('ap_response' in dto, false);
    assert.equal('signaling_app_id' in dto, false);
    assert.equal(isHlsLiveFeedSession(dto), false);
  });
});

describe('PetKitLiveFeedSessionStore', () => {
  it('replaces prior session when the same device starts again', () => {
    const store = new PetKitLiveFeedSessionStore();
    const signaling = stoppableSignaling(async () => {});

    const firstId = store.store({
      deviceId: 7,
      liveFeed: {
        channelId: 'a',
        appRtmUserId: 'app',
        devRtmUserId: 'dev',
        rtcToken: 'rtc',
        rtmToken: 'rtm',
        uid: 1,
      },
      session: {
        channelId: 'a',
        participantId: 'app',
        deviceParticipantId: 'dev',
        rtcToken: 'rtc',
        rtmToken: 'rtm',
        uid: 1,
        iceServers: [],
        gatewayAddresses: [],
        signalingAppId: 'app-id',
        apResponse: {},
      },
      signaling,
    });

    const secondId = store.store({
      deviceId: 7,
      liveFeed: {
        channelId: 'b',
        appRtmUserId: 'app',
        devRtmUserId: 'dev',
        rtcToken: 'rtc',
        rtmToken: 'rtm',
        uid: 1,
      },
      session: {
        channelId: 'b',
        participantId: 'app',
        deviceParticipantId: 'dev',
        rtcToken: 'rtc',
        rtmToken: 'rtm',
        uid: 1,
        iceServers: [],
        gatewayAddresses: [],
        signalingAppId: 'app-id',
        apResponse: {},
      },
      signaling,
    });

    assert.notEqual(firstId, secondId);
    assert.equal(store.get(firstId), undefined);
    assert.equal(store.get(secondId)?.session.channelId, 'b');
  });

  it('disconnects a displaced session and stops its signaling', () => {
    const store = new PetKitLiveFeedSessionStore();
    const disconnect = mock.fn(async () => {});
    const stopLive = mock.fn(async () => {});

    store.store({
      deviceId: 7,
      liveFeed: fakeLiveFeed('a'),
      session: fakeLiveFeedSession('a'),
      signaling: stoppableSignaling(stopLive),
      webSocket: disconnectableWebSocket(disconnect),
    });
    store.store({
      deviceId: 7,
      liveFeed: fakeLiveFeed('b'),
      session: fakeLiveFeedSession('b'),
      signaling: stoppableSignaling(mock.fn(async () => {})),
    });

    assert.equal(disconnect.mock.callCount(), 1);
    assert.equal(stopLive.mock.callCount(), 1);
  });

  it('does not stop signaling shared with the replacement session', () => {
    const store = new PetKitLiveFeedSessionStore();
    const disconnect = mock.fn(async () => {});
    const stopLive = mock.fn(async () => {});
    const signaling = stoppableSignaling(stopLive);

    store.store({
      deviceId: 7,
      liveFeed: fakeLiveFeed('a'),
      session: fakeLiveFeedSession('a'),
      signaling,
      webSocket: disconnectableWebSocket(disconnect),
    });
    store.store({
      deviceId: 7,
      liveFeed: fakeLiveFeed('b'),
      session: fakeLiveFeedSession('b'),
      signaling,
    });

    assert.equal(disconnect.mock.callCount(), 1);
    assert.equal(stopLive.mock.callCount(), 0);
  });
});

describe('PetKitLiveFeedManager connection loss', () => {
  it('tears down the stored session when the camera-side connection is lost', async () => {
    const harness = createLiveFeedManagerHarness();

    const dto = await harness.manager.getLiveFeedSession(7);
    assert.ok(dto);
    if (dto.mode !== 'webrtc') assert.fail('expected webrtc session');

    const answer = await harness.manager.exchangeLiveFeedSignal(7, {
      session_id: dto.session_id,
      offer_sdp: 'v=0\r\noffer',
    });
    assert.ok(answer);

    const onConnectionLost = harness.capturedWsOptions[0]?.onConnectionLost;
    assert.equal(typeof onConnectionLost, 'function');

    onConnectionLost!();
    await flushAsync();

    assert.equal(harness.stopLive.mock.callCount(), 1);
    assert.ok(harness.wsDisconnect.mock.callCount() >= 1);
    assert.equal(
      await harness.manager.exchangeLiveFeedSignal(7, {
        session_id: dto.session_id,
        offer_sdp: 'v=0\r\noffer',
      }),
      null,
    );
  });
});

describe('PetKitLiveFeedManager grabLiveFrame concurrency', () => {
  it('reuses one underlying session for concurrent grabs on the same device', async () => {
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
    const harness = createLiveFeedManagerHarness({
      createLiveFramePeer: () => ({
        createOffer: async () => 'v=0\r\noffer',
        applyAnswer: async () => {},
        waitForJpeg: async () => jpeg,
        close: async () => {},
      }),
    });

    const [first, second] = await Promise.all([
      harness.manager.grabLiveFrame(7),
      harness.manager.grabLiveFrame(7),
    ]);

    assert.equal(first, jpeg);
    assert.equal(second, jpeg);
    assert.equal(harness.getLiveFeed.mock.callCount(), 1);
  });

  it('caps concurrent live-frame grabs across distinct devices', async () => {
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
    const resolvers: Array<(value: Buffer | null) => void> = [];
    const harness = createLiveFeedManagerHarness({
      maxConcurrentFrameGrabs: 2,
      createLiveFramePeer: () => ({
        createOffer: async () => 'v=0\r\noffer',
        applyAnswer: async () => {},
        waitForJpeg: () =>
          new Promise<Buffer | null>((resolve) => {
            resolvers.push(resolve);
          }),
        close: async () => {},
      }),
    });

    const grabs = [
      harness.manager.grabLiveFrame(1),
      harness.manager.grabLiveFrame(2),
      harness.manager.grabLiveFrame(3),
    ];
    await flushAsync();

    assert.equal(harness.getLiveFeed.mock.callCount(), 2);
    assert.equal(resolvers.length, 2);

    const [first] = resolvers;
    assert.ok(first);
    first(jpeg);
    await flushAsync();

    assert.equal(harness.getLiveFeed.mock.callCount(), 3);
    assert.equal(resolvers.length, 3);

    for (const resolve of resolvers.slice(1)) resolve(jpeg);
    assert.deepEqual(await Promise.all(grabs), [jpeg, jpeg, jpeg]);
  });
});
