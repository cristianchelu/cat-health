import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, mock } from 'node:test';

import { isRecord } from 'shared';

import { ResponseShapeError } from '../../responseShape.ts';
import {
  chooseAgoraServer,
  deriveAgoraPassword,
  getAgoraIceServers,
  getAgoraTurnAddresses,
  parseAgoraApiResponse,
} from '../streaming/agoraApi.ts';
import {
  extractAgoraRtmCredentials,
  AgoraRtmSignaling,
} from '../streaming/agoraRtm.ts';
import {
  parseOfferSdpInfo,
  parseOfferToOrtc,
  parseSdp,
} from '../streaming/agoraSdp.ts';
import {
  AgoraWebSocketHandler,
  type AgoraWebSocketLike,
} from '../streaming/agoraWebSocket.ts';
import {
  buildLiveFeedSession,
  toLiveFeedSession,
} from '../streaming/liveFeedSession.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
const fixtureDir = join(__dirname, 'fixtures');

function loadFixture(name: string): unknown {
  return JSON.parse(readFileSync(join(fixtureDir, name), 'utf8'));
}

describe('agora edge credentials', () => {
  it('derives the TURN credential from uid, not a server-supplied username', () => {
    const uid = 778899;
    const response = parseAgoraApiResponse({
      response_body: [
        {
          buffer: {
            code: 0,
            uid,
            cert: 'ticket-1',
            edges_services: [{ ip: '192.0.2.4', port: 8000 }],
            // Server supplies an explicit username (detail['8']) but no
            // credential (detail['4']) — the credential must still be sha256(uid).
            detail: { '8': 'server-username' },
          },
        },
      ],
    });

    const address = response.addresses[0];
    assert.ok(address);
    assert.equal(address.username, 'server-username');
    assert.equal(address.credentials, deriveAgoraPassword(String(uid)));
  });

  it('refuses a reply whose TURN credential is not text', () => {
    assert.throws(
      () =>
        parseAgoraApiResponse({
          response_body: [
            {
              buffer: {
                code: 0,
                uid: 778899,
                edges_services: [{ ip: '192.0.2.7', port: 8000 }],
                detail: { '4': { nested: true } },
              },
            },
          ],
        }),
      ResponseShapeError,
    );
  });
});

const SAMPLE_OFFER_SDP = [
  'v=0',
  'o=- 0 0 IN IP4 127.0.0.1',
  's=-',
  't=0 0',
  'a=group:BUNDLE 0 1',
  'a=extmap-allow-mixed',
  'a=msid-semantic: WMS',
  'm=audio 9 UDP/TLS/RTP/SAVPF 111',
  'c=IN IP4 0.0.0.0',
  'a=rtcp:9 IN IP4 0.0.0.0',
  'a=ice-ufrag:ufrag',
  'a=ice-pwd:passwordpasswordpassword',
  'a=fingerprint:sha-256 AA:BB:CC:DD',
  'a=setup:actpass',
  'a=mid:0',
  'a=sendrecv',
  'a=rtpmap:111 opus/48000/2',
  'a=extmap:1 urn:ietf:params:rtp-hdrext:ssrc-audio-level',
  'a=candidate:1 1 udp 2122260223 192.168.1.2 50000 typ host',
  'm=video 9 UDP/TLS/RTP/SAVPF 96',
  'c=IN IP4 0.0.0.0',
  'a=rtcp:9 IN IP4 0.0.0.0',
  'a=ice-ufrag:ufrag',
  'a=ice-pwd:passwordpasswordpassword',
  'a=fingerprint:sha-256 AA:BB:CC:DD',
  'a=setup:actpass',
  'a=mid:1',
  'a=recvonly',
  'a=rtpmap:96 H264/90000',
  'a=fmtp:96 profile-level-id=42e01f',
  'a=rtcp-fb:96 nack',
  'a=extmap:2 http://www.webrtc.org/experiments/rtp-hdrext/abs-send-time',
].join('\r\n');

class FakeAgoraSocket extends EventTarget implements AgoraWebSocketLike {
  private closed = false;

  send(data: string): void {
    const message: unknown = JSON.parse(data);
    if (isRecord(message) && message._type === 'join_v3') {
      queueMicrotask(() => {
        if (this.closed) return;
        this.dispatchEvent(
          new MessageEvent('message', {
            data: JSON.stringify({
              _result: 'success',
              _message: {
                ortc: {
                  iceParameters: {
                    iceUfrag: 'server-ufrag',
                    icePwd: 'server-pwd-server-pwd',
                    candidates: [
                      {
                        foundation: '1',
                        ip: '10.0.0.1',
                        port: 4000,
                        priority: 1,
                        protocol: 'udp',
                        type: 'host',
                      },
                    ],
                  },
                  dtlsParameters: {
                    fingerprints: [
                      {
                        hashFunction: 'sha-256',
                        fingerprint: '11:22:33:44',
                      },
                    ],
                  },
                  rtpCapabilities: {
                    recv: {
                      audioCodecs: [
                        {
                          payloadType: 111,
                          rtpMap: {
                            encodingName: 'opus',
                            clockRate: 48000,
                            encodingParameters: 2,
                          },
                          rtcpFeedbacks: [],
                          fmtp: { parameters: {} },
                        },
                      ],
                      audioExtensions: [
                        {
                          entry: 1,
                          extensionName:
                            'urn:ietf:params:rtp-hdrext:ssrc-audio-level',
                        },
                      ],
                      videoCodecs: [
                        {
                          payloadType: 96,
                          rtpMap: {
                            encodingName: 'H264',
                            clockRate: 90000,
                          },
                          rtcpFeedbacks: [{ type: 'nack' }],
                          fmtp: {
                            parameters: { 'profile-level-id': '42e01f' },
                          },
                        },
                      ],
                      videoExtensions: [
                        {
                          entry: 2,
                          extensionName:
                            'http://www.webrtc.org/experiments/rtp-hdrext/abs-send-time',
                        },
                      ],
                    },
                  },
                },
              },
            }),
          }),
        );
      });
    }
  }

  close(): void {
    this.closed = true;
    this.dispatchEvent(new Event('close'));
  }
}

describe('agoraApi', () => {
  it('derives TURN passwords from uid', () => {
    const password = deriveAgoraPassword(900001);
    assert.match(password, /^[a-f0-9]{64}$/);
  });

  it('parses choose-server fixture into gateway and turn blocks', () => {
    const response = parseAgoraApiResponse(
      loadFixture('agora-choose-server.json'),
    );

    assert.deepEqual(
      [
        response.uid,
        response.cname,
        response.addresses.length,
        getAgoraTurnAddresses(response).length,
      ],
      [900001, 'channel-abc', 1, 1],
    );
  });

  it('offers TURN servers from the turn block', () => {
    const response = parseAgoraApiResponse(
      loadFixture('agora-choose-server.json'),
    );

    const iceServers = getAgoraIceServers(response);

    assert.ok(iceServers.length >= 3);
    assert.match(String(iceServers[0]?.urls), /^turn:/);
  });

  it('chooseAgoraServer returns parsed response from first successful endpoint', async () => {
    const fixture = loadFixture('agora-choose-server.json');
    const fetchMock = mock.fn(
      async () => new Response(JSON.stringify(fixture), { status: 200 }),
    );

    const response = await chooseAgoraServer(
      {
        appId: 'test-app-id',
        token: 'rtc-token',
        channelName: 'channel-abc',
        userId: 900001,
      },
      fetchMock,
    );

    assert.equal(response.cname, 'channel-abc');
    assert.equal(fetchMock.mock.callCount(), 1);
  });
});

describe('agoraRtm', () => {
  it('extracts RTM credentials from live feed payload', () => {
    const credentials = extractAgoraRtmCredentials({
      channelId: 'channel-abc',
      appRtmUserId: 'app_900001',
      devRtmUserId: 'dev_501',
      rtcToken: 'rtc',
      rtmToken: 'rtm',
      uid: 900001,
    });

    assert.deepEqual(credentials, {
      appUserId: 'app_900001',
      deviceUserId: 'dev_501',
      token: 'rtm',
    });
  });

  it('startLive sends start_live and begins heartbeat loop', async () => {
    const fetchMock = mock.fn(
      async () =>
        new Response(
          JSON.stringify({ result: 'success', code: 'message_sent' }),
          { status: 200 },
        ),
    );

    const signaling = new AgoraRtmSignaling('test-app-id', {
      fetchImpl: fetchMock,
    });

    const started = await signaling.startLive({
      channelId: 'channel-abc',
      appRtmUserId: 'app_900001',
      devRtmUserId: 'dev_501',
      rtcToken: 'rtc',
      rtmToken: 'rtm',
      uid: 900001,
    });

    assert.equal(started, true);
    assert.ok(fetchMock.mock.callCount() >= 1);

    await signaling.stopLive();
  });
});

describe('agoraSdp', () => {
  it('parses offer SDP media, ICE, and candidates', () => {
    const parsed = parseSdp(SAMPLE_OFFER_SDP);
    assert.equal(parsed.media.length, 2);
    assert.equal(parsed.media[0]?.iceUfrag, 'ufrag');
    assert.equal(parsed.media[1]?.rtp[0]?.codec, 'H264');
    assert.equal(parsed.media[0]?.candidates.length, 1);
  });

  it("reads an offer's ICE credentials and directions", () => {
    const info = parseOfferSdpInfo(SAMPLE_OFFER_SDP);
    assert.ok(info);
    assert.equal(info.iceUfrag, 'ufrag');
    assert.equal(info.videoDirection, 'recvonly');
  });

  it('builds ORTC capabilities from offer SDP', () => {
    const ortc = parseOfferToOrtc(SAMPLE_OFFER_SDP);
    assert.ok(ortc);
    const { iceParameters, dtlsParameters } = ortc;
    assert.ok(isRecord(iceParameters) && isRecord(dtlsParameters));
    assert.equal(iceParameters.iceUfrag, 'ufrag');
    assert.equal(dtlsParameters.role, 'client');
    assert.ok(Array.isArray(iceParameters.candidates));
    assert.equal(iceParameters.candidates.length, 1);
  });
});

describe('agoraWebSocket', () => {
  it('joins via mocked edge socket and returns answer SDP', async () => {
    const fake = new FakeAgoraSocket();
    const handler = new AgoraWebSocketHandler({
      connect: async (url) => {
        assert.match(url, /192-0-2-45\.edge\.agora\.io:4700/);
        return fake;
      },
      joinTimeoutMs: 2000,
      connectTimeoutMs: 2000,
    });

    const answer = await handler.connectAndJoin({
      liveFeed: {
        channelId: 'channel-abc',
        appRtmUserId: 'app_900001',
        devRtmUserId: 'dev_501',
        rtcToken: 'rtc-token',
        rtmToken: 'rtm-token',
        uid: 900001,
      },
      offerSdp: SAMPLE_OFFER_SDP,
      sessionId: 'session-1',
      appId: 'test-app-id',
      apResponse: { code: 0, cname: 'channel-abc' },
      gatewayAddresses: [
        {
          ip: '192.0.2.45',
          port: 4700,
          username: '900001',
          credentials: 'pw',
          ticket: 'ticket',
          fingerprint: null,
        },
      ],
    });

    assert.ok(answer);
    assert.match(answer, /^v=0/);
    assert.match(answer, /a=fingerprint:sha-256 11:22:33:44/);
    assert.match(answer, /m=video /);

    await handler.disconnect();
  });

  it('closes a late-arriving socket when the connect timeout wins the race', async () => {
    const closeMock = mock.fn();
    const lateSocket: AgoraWebSocketLike = {
      send: () => {},
      close: closeMock,
      addEventListener: () => {},
      removeEventListener: () => {},
    };

    const handler = new AgoraWebSocketHandler({
      connect: () =>
        new Promise((resolve) => {
          setTimeout(() => resolve(lateSocket), 60);
        }),
      connectTimeoutMs: 10,
      joinTimeoutMs: 10,
    });

    const answer = await handler.connectAndJoin({
      liveFeed: {
        channelId: 'channel-abc',
        appRtmUserId: 'app_900001',
        devRtmUserId: 'dev_501',
        rtcToken: 'rtc-token',
        rtmToken: 'rtm-token',
        uid: 900001,
      },
      offerSdp: SAMPLE_OFFER_SDP,
      sessionId: 'session-1',
      appId: 'test-app-id',
      apResponse: { code: 0, cname: 'channel-abc' },
      gatewayAddresses: [
        {
          ip: '192.0.2.45',
          port: 4700,
          username: '900001',
          credentials: 'pw',
          ticket: 'ticket',
          fingerprint: null,
        },
      ],
    });

    assert.equal(answer, null);

    // The losing connect resolves after the timeout; the orphaned socket must
    // still be closed once it arrives.
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(closeMock.mock.callCount(), 1);
  });
});

describe('liveFeedSession', () => {
  it('maps live feed + agora response into a session DTO', () => {
    const agoraResponse = parseAgoraApiResponse(
      loadFixture('agora-choose-server.json'),
    );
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
    assert.equal(session.channelId, 'channel-abc');
    assert.equal(session.signalingAppId, 'test-app-id');
    assert.ok(session.iceServers.length > 0);
    assert.equal(session.gatewayAddresses[0]?.ip, '192.0.2.45');
    assert.equal(session.apResponse.cname, 'channel-abc');
  });

  it('buildLiveFeedSession fetches choose-server and returns session', async () => {
    const fixture = loadFixture('agora-choose-server.json');
    const fetchMock = mock.fn(
      async () => new Response(JSON.stringify(fixture), { status: 200 }),
    );

    const session = await buildLiveFeedSession(
      {
        channelId: 'channel-abc',
        appRtmUserId: 'app_900001',
        devRtmUserId: 'dev_501',
        rtcToken: 'rtc-token',
        rtmToken: 'rtm-token',
        uid: 900001,
      },
      {
        appId: 'test-app-id',
        fetchImpl: fetchMock,
      },
    );

    assert.ok(session);
    assert.equal(session?.participantId, 'app_900001');
  });
});
