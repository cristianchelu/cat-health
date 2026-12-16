/**
 * Decode Annex-B H.264 into a single JPEG via ffmpeg (stdin → stdout).
 */

import { execa } from 'execa';

export interface FfmpegJpegDecoder {
  write(nalUnit: Buffer): void;
  /** Close stdin so ffmpeg can finish decoding. */
  end(): void;
  jpeg: Promise<Buffer | null>;
  close(): void;
}

export interface StartFfmpegJpegDecoderOptions {
  ffmpegPath?: string;
  timeoutMs?: number;
}

export function startFfmpegJpegDecoder(
  options: StartFfmpegJpegDecoderOptions = {},
): FfmpegJpegDecoder {
  const ffmpegPath = options.ffmpegPath ?? 'ffmpeg';
  const timeoutMs = options.timeoutMs ?? 8_000;

  const proc = execa(
    ffmpegPath,
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-analyzeduration',
      '0',
      '-probesize',
      '32',
      '-f',
      'h264',
      '-i',
      'pipe:0',
      '-frames:v',
      '1',
      '-f',
      'image2',
      'pipe:1',
    ],
    {
      stdin: 'pipe',
      stdout: 'pipe',
      stderr: 'pipe',
      reject: false,
      encoding: 'buffer',
    },
  );

  const chunks: Buffer[] = [];
  const stdout = proc.stdout;
  void (async () => {
    if (!stdout) return;
    for await (const chunk of stdout) chunks.push(Buffer.from(chunk));
  })().catch(() => {});

  let settled = false;
  let resolveJpeg: (value: Buffer | null) => void = () => {};
  const jpeg = new Promise<Buffer | null>((resolve) => {
    resolveJpeg = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
  });

  const timer = setTimeout(() => {
    resolveJpeg(chunks.length > 0 ? Buffer.concat(chunks) : null);
    killProcess();
  }, timeoutMs);

  void proc.then((result) => {
    clearTimeout(timer);
    if (chunks.length > 0) {
      resolveJpeg(Buffer.concat(chunks));
      return;
    }
    if (result.exitCode !== 0) {
      resolveJpeg(null);
      return;
    }
    resolveJpeg(null);
  });

  function killProcess() {
    try {
      proc.kill('SIGKILL');
    } catch {
      // already exited
    }
  }

  return {
    write(nalUnit: Buffer) {
      if (settled || nalUnit.length === 0) return;
      try {
        proc.stdin?.write(nalUnit);
      } catch {
        // stdin closed after first frame / kill
      }
    },
    end() {
      try {
        proc.stdin?.end();
      } catch {
        // ignore
      }
    },
    jpeg,
    close() {
      clearTimeout(timer);
      try {
        proc.stdin?.end();
      } catch {
        // ignore
      }
      killProcess();
      resolveJpeg(chunks.length > 0 ? Buffer.concat(chunks) : null);
    },
  };
}
