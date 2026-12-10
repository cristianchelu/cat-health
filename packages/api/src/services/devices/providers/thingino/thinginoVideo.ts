import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { execa } from 'execa';

/**
 * Segments come from the camera, so ffmpeg is told what they are rather than
 * left to guess: a file it would detect as a playlist or concat script could
 * name other files for it to read. Only local files may be opened.
 */
const SEGMENT_INPUT = ['-protocol_whitelist', 'file', '-f', 'mp4'];

/**
 * Rewrites one downloaded segment in `dir` with its timestamps reset to zero.
 * Thingino MP4s keep a running PTS, so container duration is the last
 * timestamp rather than clip length, and concat-copy without a reset makes
 * -ss/-t a no-op.
 */
export async function normalizeSegment(
  dir: string,
  name: string,
  outName: string,
): Promise<void> {
  await execa(
    'ffmpeg',
    [
      '-y',
      '-loglevel',
      'warning',
      ...SEGMENT_INPUT,
      '-i',
      name,
      '-c',
      'copy',
      '-bsf:v',
      'setts=ts=PTS-STARTPTS',
      '-bsf:a',
      'setts=ts=PTS-STARTPTS',
      outName,
    ],
    { cwd: dir },
  );
}

/** Joins normalized segments in `dir` and cuts `[startTrim, startTrim + duration)` into `outputPath`. */
export async function concatAndTrim(
  dir: string,
  segments: string[],
  startTrim: number,
  duration: number,
  outputPath: string,
): Promise<void> {
  await writeFile(
    path.join(dir, 'filelist.txt'),
    segments.map((name) => `file '${name}'`).join('\n'),
  );
  await execa(
    'ffmpeg',
    [
      '-y',
      '-loglevel',
      'warning',
      '-protocol_whitelist',
      'file',
      '-f',
      'concat',
      '-safe',
      '0',
      '-i',
      'filelist.txt',
      '-ss',
      String(startTrim),
      '-t',
      String(duration),
      '-c',
      'copy',
      path.resolve(outputPath),
    ],
    { cwd: dir },
  );
}
