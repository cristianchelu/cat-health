import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { execa } from 'execa';

import { normalizeSegment } from '../thinginoVideo.ts';

const hasFfmpeg = await execa('ffmpeg', ['-version']).then(
  () => true,
  () => false,
);

describe(
  'normalizeSegment',
  { skip: !hasFfmpeg && 'ffmpeg is not installed' },
  () => {
    let dir: string;

    before(async () => {
      dir = await mkdtemp(join(tmpdir(), 'thingino-video-'));
      await execa(
        'ffmpeg',
        [
          '-loglevel',
          'error',
          '-f',
          'lavfi',
          '-i',
          'color=c=black:s=16x16:d=1',
          '-c:v',
          'mpeg4',
          'clip.mp4',
        ],
        { cwd: dir },
      );
    });

    after(async () => {
      await rm(dir, { recursive: true, force: true });
    });

    it('normalizes an MP4 segment', async () => {
      await normalizeSegment(dir, 'clip.mp4', 'norm-clip.mp4');
    });

    // A camera serves a script in place of a segment, naming another file for
    // ffmpeg to read instead.
    it('refuses a segment that is not an MP4', async () => {
      await writeFile(
        join(dir, 'seg-000.mp4'),
        "ffconcat version 1.0\nfile 'clip.mp4'\n",
      );
      await assert.rejects(
        normalizeSegment(dir, 'seg-000.mp4', 'norm-seg-000.mp4'),
      );
    });
  },
);
