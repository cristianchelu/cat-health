// Ported from homeassistant_petkit/agora_sdp.py

export interface ParsedSdpFingerprint {
  hash: string;
  fingerprint: string;
}

export interface ParsedSdpRtp {
  payload: number;
  codec: string;
  rate: number;
  encoding: string | null;
}

export interface ParsedSdpFmtp {
  payload: number;
  config: string;
}

export interface ParsedSdpRtcpFb {
  payload: number | string;
  type: string;
  subtype?: string;
}

export interface ParsedSdpExt {
  value: number;
  uri: string;
}

export interface ParsedSdpCandidate {
  foundation: string;
  component: number;
  protocol: string;
  priority: number;
  ip: string;
  port: number;
  type: string;
  generation?: number;
}

export interface ParsedSdpMedia {
  type: string;
  port: number;
  protocol: string;
  payloads: string;
  rtp: ParsedSdpRtp[];
  fmtp: ParsedSdpFmtp[];
  rtcpFb: ParsedSdpRtcpFb[];
  ext: ParsedSdpExt[];
  fingerprints: ParsedSdpFingerprint[];
  candidates: ParsedSdpCandidate[];
  attributes: Record<string, string>;
  direction?: string;
  iceUfrag?: string;
  icePwd?: string;
  setup?: string;
  mid?: string;
  iceOptions?: string;
  fingerprint?: ParsedSdpFingerprint;
}

export interface ParsedSdp {
  media: ParsedSdpMedia[];
  version?: string;
  name?: string;
  origin?: {
    username: string;
    sessionId: string;
    sessionVersion: string;
    netType: string;
    ipVer: string;
    address: string;
  };
  groups?: Array<{ type: string; mids: string }>;
  msidSemantic?: { semantic: string; token: string };
  fingerprints?: ParsedSdpFingerprint[];
  iceUfrag?: string;
  icePwd?: string;
  extmapAllowMixed?: boolean;
  fingerprint?: ParsedSdpFingerprint;
}

export interface OfferSdpInfo {
  parsedSdp: ParsedSdp;
  fingerprint: string;
  iceUfrag: string;
  icePwd: string;
  audioExtensions: Array<{
    entry: number | undefined;
    extensionName: string | undefined;
  }>;
  videoExtensions: Array<{
    entry: number | undefined;
    extensionName: string | undefined;
  }>;
  audioDirection: string;
  videoDirection: string;
  extmapAllowMixed: boolean;
  setupRole: string;
}

type OrtcCaps = {
  audioCodecs: Array<Record<string, unknown>>;
  audioExtensions: Array<Record<string, unknown>>;
  videoCodecs: Array<Record<string, unknown>>;
  videoExtensions: Array<Record<string, unknown>>;
};

export class SdpParser {
  static parse(sdp: string): ParsedSdp {
    const parsed: ParsedSdp = { media: [] };
    let currentMedia: ParsedSdpMedia | null = null;

    for (const line of sdp
      .split(/\r?\n/)
      .map((ln) => ln.trim())
      .filter(Boolean)) {
      if (!line.includes('=')) continue;

      const eq = line.indexOf('=');
      const lineType = line.slice(0, eq);
      const value = line.slice(eq + 1);

      if (lineType === 'm') {
        currentMedia = SdpParser.handleMedia(parsed, value);
      } else if (lineType === 'a') {
        SdpParser.handleAttribute(currentMedia, parsed, value);
      } else {
        SdpParser.handleBasicLine(parsed, lineType, value);
      }
    }

    return parsed;
  }

  private static handleBasicLine(
    target: ParsedSdp,
    lineType: string,
    value: string,
  ): void {
    if (lineType === 'v') {
      target.version = value;
      return;
    }
    if (lineType === 's') {
      target.name = value;
      return;
    }
    if (lineType === 'o') {
      const [username, sessionId, sessionVersion, netType, ipVer, address] =
        value.split(/\s+/);
      if (
        username != null &&
        sessionId != null &&
        sessionVersion != null &&
        netType != null &&
        ipVer != null &&
        address != null
      ) {
        target.origin = {
          username,
          sessionId,
          sessionVersion,
          netType,
          ipVer,
          address,
        };
      }
    }
  }

  private static handleMedia(parsed: ParsedSdp, value: string): ParsedSdpMedia {
    const parts = value.split(/\s+/);
    const media: ParsedSdpMedia = {
      type: parts[0] ?? 'audio',
      port: Number(parts[1] ?? 0),
      protocol: parts[2] ?? '',
      payloads: parts.slice(3).join(' '),
      rtp: [],
      fmtp: [],
      rtcpFb: [],
      ext: [],
      fingerprints: [],
      candidates: [],
      attributes: {},
    };
    parsed.media.push(media);
    return media;
  }

  /**
   * One `a=` line. `media` is the section the line sits in, or null before the
   * first `m=` line, where it describes the whole session.
   */
  private static handleAttribute(
    media: ParsedSdpMedia | null,
    globalParsed: ParsedSdp,
    lineValue: string,
  ): void {
    const colon = lineValue.indexOf(':');
    const attr = colon === -1 ? lineValue : lineValue.slice(0, colon);
    const val = colon === -1 ? undefined : lineValue.slice(colon + 1);
    const holder = media ?? globalParsed;

    if (
      attr === 'sendrecv' ||
      attr === 'sendonly' ||
      attr === 'recvonly' ||
      attr === 'inactive'
    ) {
      if (media) media.direction = attr;
      return;
    }

    if (attr === 'extmap-allow-mixed') {
      globalParsed.extmapAllowMixed = true;
      return;
    }

    if (attr === 'ice-ufrag') {
      holder.iceUfrag = val;
      return;
    }
    if (attr === 'ice-pwd') {
      holder.icePwd = val;
      return;
    }
    if (attr === 'setup' || attr === 'mid' || attr === 'ice-options') {
      if (media) SdpParser.setMediaLineAttribute(media, attr, val);
      return;
    }

    if (attr === 'fingerprint' && val) {
      const [hash, fingerprint] = val.split(/\s+/);
      if (hash && fingerprint) {
        const fp = { hash, fingerprint };
        holder.fingerprints = [...(holder.fingerprints ?? []), fp];
        holder.fingerprint = fp;
      }
      return;
    }

    if (media && val) SdpParser.handleMediaAttribute(media, attr, val);

    if (attr === 'group' && val) {
      const parts = val.split(/\s+/);
      globalParsed.groups = globalParsed.groups ?? [];
      globalParsed.groups.push({
        type: parts[0] ?? '',
        mids: parts.slice(1).join(' '),
      });
      return;
    }

    if (attr === 'msid-semantic' && val) {
      const parts = val.split(/\s+/);
      globalParsed.msidSemantic = {
        semantic: parts[0] ?? '',
        token: parts[1] ?? '',
      };
    }
  }

  private static setMediaLineAttribute(
    media: ParsedSdpMedia,
    attr: 'setup' | 'mid' | 'ice-options',
    val: string | undefined,
  ): void {
    if (attr === 'setup') media.setup = val;
    else if (attr === 'mid') media.mid = val;
    else media.iceOptions = val;
  }

  /** The `a=` lines only a media section carries. */
  private static handleMediaAttribute(
    media: ParsedSdpMedia,
    attr: string,
    val: string,
  ): void {
    if (attr === 'rtpmap') {
      const [payloadStr, rest = ''] = val.split(/\s+/, 2);
      const mapParts = rest.split('/');
      media.rtp.push({
        payload: Number(payloadStr),
        codec: mapParts[0] ?? '',
        rate: mapParts[1] ? Number(mapParts[1]) : 90000,
        encoding: mapParts[2] ?? null,
      });
      return;
    }

    if (attr === 'fmtp') {
      const space = val.indexOf(' ');
      media.fmtp.push({
        payload: Number(space === -1 ? val : val.slice(0, space)),
        config: space === -1 ? '' : val.slice(space + 1),
      });
      return;
    }

    if (attr === 'rtcp-fb') {
      const parts = val.split(/\s+/);
      const payloadRaw = parts[0] ?? '';
      const payload = payloadRaw === '*' ? payloadRaw : Number(payloadRaw);
      media.rtcpFb.push({
        payload,
        type: parts[1] ?? '',
        subtype: parts[2],
      });
      return;
    }

    if (attr === 'extmap') {
      const [idWithDirection, uri] = val.split(/\s+/);
      const [extId] = (idWithDirection ?? '').split('/', 1);
      if (extId && uri) media.ext.push({ value: Number(extId), uri });
      return;
    }

    if (attr === 'candidate') {
      const parts = val.split(/\s+/);
      const [foundation, component, protocol, priority, ip, port, , type] =
        parts;
      if (
        foundation == null ||
        protocol == null ||
        ip == null ||
        type == null
      ) {
        return;
      }
      const candidate: ParsedSdpCandidate = {
        foundation,
        component: Number(component),
        protocol,
        priority: Number(priority),
        ip,
        port: Number(port),
        type,
      };
      const generation = parts[parts.indexOf('generation') + 1];
      if (parts.includes('generation') && generation) {
        candidate.generation = Number(generation);
      }
      media.candidates.push(candidate);
    }
  }
}

export function parseOfferSdpInfo(offerSdp: string): OfferSdpInfo | null {
  try {
    const parsedSdp = SdpParser.parse(offerSdp);

    let fingerprint = '';
    if (parsedSdp.fingerprint) {
      fingerprint = parsedSdp.fingerprint.hash;
    } else {
      for (const media of parsedSdp.media) {
        if (media.fingerprint) {
          fingerprint = media.fingerprint.hash;
          break;
        }
      }
    }

    let iceUfrag = parsedSdp.iceUfrag ?? '';
    let icePwd = parsedSdp.icePwd ?? '';
    if (!iceUfrag || !icePwd) {
      for (const media of parsedSdp.media) {
        if (!iceUfrag && media.iceUfrag) iceUfrag = media.iceUfrag;
        if (!icePwd && media.icePwd) icePwd = media.icePwd;
        if (iceUfrag && icePwd) break;
      }
    }

    const audioExtensions: OfferSdpInfo['audioExtensions'] = [];
    const videoExtensions: OfferSdpInfo['videoExtensions'] = [];
    let audioDirection = 'sendrecv';
    let videoDirection = 'sendrecv';

    for (const media of parsedSdp.media) {
      const mediaType = media.type;
      const direction = media.direction ?? 'sendrecv';

      if (mediaType === 'audio') audioDirection = direction;
      else if (mediaType === 'video') videoDirection = direction;

      for (const extension of media.ext) {
        const entry = {
          entry: extension.value,
          extensionName: extension.uri,
        };
        if (mediaType === 'audio') audioExtensions.push(entry);
        else if (mediaType === 'video') videoExtensions.push(entry);
      }
    }

    let setupRole = 'actpass';
    for (const media of parsedSdp.media) {
      if (media.setup) {
        setupRole = media.setup;
        break;
      }
    }

    return {
      parsedSdp,
      fingerprint,
      iceUfrag,
      icePwd,
      audioExtensions,
      videoExtensions,
      audioDirection,
      videoDirection,
      extmapAllowMixed: Boolean(parsedSdp.extmapAllowMixed),
      setupRole,
    };
  } catch {
    return null;
  }
}

function candidatesFromOffer(
  parsed: ParsedSdp,
): Array<Record<string, unknown>> {
  const converted: Array<Record<string, unknown>> = [];
  for (const media of parsed.media) {
    for (const candidate of media.candidates) {
      converted.push({
        foundation: candidate.foundation,
        ip: candidate.ip,
        port: candidate.port,
        priority: candidate.priority,
        protocol: candidate.protocol,
        type: candidate.type,
      });
    }
  }
  return converted;
}

/** The capability sets a media section's direction contributes codecs to. */
function capsForDirection(
  direction: string,
  sendCaps: OrtcCaps,
  recvCaps: OrtcCaps,
): OrtcCaps[] {
  if (direction === 'sendonly') return [sendCaps];
  if (direction === 'recvonly') return [recvCaps];
  return [sendCaps, recvCaps];
}

export function parseOfferToOrtc(
  offerSdp: string,
): Record<string, unknown> | null {
  const parsed = SdpParser.parse(offerSdp);

  let iceParameters: Record<string, unknown> = {};
  let dtlsParameters: Record<string, unknown> = {};

  for (const media of parsed.media) {
    if (Object.keys(iceParameters).length === 0 && media.iceUfrag) {
      iceParameters = {
        iceUfrag: media.iceUfrag,
        icePwd: media.icePwd,
      };
    }
    if (
      Object.keys(dtlsParameters).length === 0 &&
      media.fingerprints.length > 0
    ) {
      dtlsParameters = {
        fingerprints: media.fingerprints.map((fingerprint) => ({
          hashFunction: fingerprint.hash,
          fingerprint: fingerprint.fingerprint,
        })),
      };
    }
  }

  if (Object.keys(iceParameters).length === 0 && parsed.iceUfrag) {
    iceParameters = {
      iceUfrag: parsed.iceUfrag,
      icePwd: parsed.icePwd,
    };
  }

  if (
    Object.keys(dtlsParameters).length === 0 &&
    parsed.fingerprints &&
    parsed.fingerprints.length > 0
  ) {
    dtlsParameters = {
      fingerprints: parsed.fingerprints.map((fingerprint) => ({
        hashFunction: fingerprint.hash,
        fingerprint: fingerprint.fingerprint,
      })),
    };
  }

  dtlsParameters.role = 'client';

  const offerCandidates = candidatesFromOffer(parsed);
  if (offerCandidates.length > 0) {
    iceParameters.candidates = offerCandidates;
  }

  const sendCaps: OrtcCaps = {
    audioCodecs: [],
    audioExtensions: [],
    videoCodecs: [],
    videoExtensions: [],
  };
  const recvCaps: OrtcCaps = {
    audioCodecs: [],
    audioExtensions: [],
    videoCodecs: [],
    videoExtensions: [],
  };

  for (const media of parsed.media) {
    const mediaType = media.type;
    const direction = media.direction ?? 'sendrecv';

    const codecs: Array<Record<string, unknown>> = [];
    for (const rtp of media.rtp) {
      const payloadType = rtp.payload;
      const rtcpFeedbacks = media.rtcpFb
        .filter(
          (feedback) =>
            feedback.payload === payloadType || feedback.payload === '*',
        )
        .map((feedback) => ({
          type: feedback.type,
          parameter: feedback.subtype,
        }));

      const parameters: Record<string, string> = {};
      for (const fmtp of media.fmtp) {
        if (fmtp.payload !== payloadType) continue;
        for (const part of fmtp.config.split(';')) {
          if (!part.includes('=')) continue;
          const eq = part.indexOf('=');
          parameters[part.slice(0, eq).trim()] = part.slice(eq + 1).trim();
        }
      }

      codecs.push({
        payloadType,
        rtpMap: {
          encodingName: rtp.codec,
          clockRate: rtp.rate,
          encodingParameters: rtp.encoding,
        },
        rtcpFeedbacks,
        fmtp: { parameters },
      });
    }

    const extensions = media.ext.map((extension) => ({
      entry: extension.value,
      extensionName: extension.uri,
    }));

    for (const target of capsForDirection(direction, sendCaps, recvCaps)) {
      if (mediaType === 'video') {
        target.videoCodecs.push(...codecs);
        target.videoExtensions.push(...extensions);
      } else if (mediaType === 'audio') {
        target.audioCodecs.push(...codecs);
        target.audioExtensions.push(...extensions);
      }
    }
  }

  if (!iceParameters.iceUfrag || !dtlsParameters.fingerprints) {
    return null;
  }

  return {
    iceParameters,
    dtlsParameters,
    rtpCapabilities: {
      send: sendCaps,
      recv: recvCaps,
    },
    version: '2',
  };
}
