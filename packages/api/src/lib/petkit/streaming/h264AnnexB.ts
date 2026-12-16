/**
 * Collect Annex-B NAL units from H.264 RTP payloads (RFC 6184).
 */

import { H264RtpPayload, NalUnitType } from 'werift';

export class H264AnnexBCollector {
  private fragment: Buffer | undefined;

  /** Returns a complete Annex-B NAL unit when one is finished; otherwise null. */
  push(rtpPayload: Buffer): Buffer | null {
    const [indicator, fuHeader] = rtpPayload;
    if (indicator === undefined) {
      return null;
    }

    const nalUnitType = indicator & 0x1f;
    if (nalUnitType === NalUnitType.fu_a && fuHeader !== undefined) {
      const start = (fuHeader >> 7) & 1;
      if (start) {
        this.fragment = undefined;
      }
    }

    const parsed = H264RtpPayload.deSerialize(rtpPayload, this.fragment);
    this.fragment = parsed.fragment;
    return parsed.payload ?? null;
  }

  reset(): void {
    this.fragment = undefined;
  }
}
