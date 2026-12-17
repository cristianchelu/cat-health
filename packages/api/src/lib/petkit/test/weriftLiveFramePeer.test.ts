import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { execa } from 'execa';

import { SKIP_WITHOUT_FFMPEG } from '../../../../test/helpers/ffmpeg.ts';
import { H264AnnexBCollector } from '../streaming/h264AnnexB.ts';
import { startFfmpegJpegDecoder } from '../streaming/ffmpegJpeg.ts';
import { createWeriftLiveFramePeer } from '../streaming/weriftLiveFramePeer.ts';

describe('H264AnnexBCollector', () => {
  it('emits Annex-B for a single NAL unit packet', () => {
    const singleNal = Buffer.from([0x65, 0x88, 0x84, 0x00, 0x33]);
    const collector = new H264AnnexBCollector();
    const out = collector.push(singleNal);

    assert.ok(out);
    assert.deepEqual(out.subarray(0, 4), Buffer.from([0, 0, 0, 1]));
    assert.equal(out[4], 0x65);
  });

  it('reassembles FU-A fragments into one Annex-B NAL', () => {
    const collector = new H264AnnexBCollector();

    // FU indicator: F=0 NRI=3 type=28 → 0x7c
    // FU header start: S=1 E=0 type=5 → 0x85
    const fuStart = Buffer.from([0x7c, 0x85, 0xaa, 0xbb]);
    assert.equal(collector.push(fuStart), null);

    // FU header end: S=0 E=1 type=5 → 0x45
    const fuEnd = Buffer.from([0x7c, 0x45, 0xcc, 0xdd]);
    const out = collector.push(fuEnd);
    assert.ok(out);

    assert.deepEqual(out.subarray(0, 4), Buffer.from([0, 0, 0, 1]));
    const nalHeader = out[4];
    assert.ok(nalHeader !== undefined);
    assert.equal(nalHeader & 0x1f, 5);
    assert.deepEqual(out.subarray(5), Buffer.from([0xaa, 0xbb, 0xcc, 0xdd]));
  });
});

describe('startFfmpegJpegDecoder', { skip: SKIP_WITHOUT_FFMPEG }, () => {
  it('produces a JPEG when fed a complete H.264 IDR', async () => {
    const encoded = await execa(
      'ffmpeg',
      [
        '-hide_banner',
        '-loglevel',
        'error',
        '-f',
        'lavfi',
        '-i',
        'color=c=red:s=48x48:d=1',
        '-frames:v',
        '1',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        '-f',
        'h264',
        'pipe:1',
      ],
      { encoding: 'buffer' },
    );

    const annexB = Buffer.from(encoded.stdout);
    assert.ok(annexB.length > 32);

    const decoder = startFfmpegJpegDecoder({ timeoutMs: 5_000 });
    const mid = Math.floor(annexB.length / 2);
    decoder.write(annexB.subarray(0, mid));
    decoder.write(annexB.subarray(mid));
    decoder.end();

    const jpeg = await decoder.jpeg;
    decoder.close();

    assert.ok(jpeg, 'expected ffmpeg to emit a JPEG');
    assert.equal(jpeg[0], 0xff);
    assert.equal(jpeg[1], 0xd8);
  });
});

describe('createWeriftLiveFramePeer', () => {
  it('createOffer produces an H264 recvonly SDP', async () => {
    const peer = createWeriftLiveFramePeer();
    try {
      const sdp = await peer.createOffer([
        { urls: 'stun:stun.l.google.com:19302' },
      ]);
      assert.match(sdp, /a=rtpmap:\d+ h264\/90000/i);
      assert.match(sdp, /a=recvonly/);
    } finally {
      await peer.close();
    }
  });
});
