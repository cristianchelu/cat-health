import { format } from 'date-fns';

/** Overlap padding around a visit when selecting hour directories and files. */
export const BUFFER_SECONDS = 60;

/** Used when the camera does not report a segment length. */
export const DEFAULT_CLIP_DURATION_SECONDS = 60;

/**
 * Raptor writes two trees under the record root: the 24/7 recorder's day
 * directories, which is what we read, and RMD's motion clips in `clips/`,
 * which we do not touch. A day holds its segments flat, `YYYY-MM-DD/HH-MM-SS.mp4`,
 * or one level down in hour directories, `YYYY-MM-DD/HH/HH-MM-SS.mp4`, which
 * is the default since rmr's `hour_dirs` (2026-11). The agent's `duration` is
 * `clip_length_sec` -- the motion-clip length -- so it says nothing about the
 * 24/7 segments, which rotate on `segment_minutes` (default 5).
 */
export const DEFAULT_RAPTOR_CLIP_DURATION_SECONDS = 300;

const PRUDYNT_FILENAME = /^%Y\/%m\/%d\/%H-%M-%S(?:\.mp4)?$/i;
const PRUDYNT_DEVICE_PATH = /^(?:%hostname)?$/i;
const PRUDYNT_PATH =
  /(?:^|\/)(\d{4})\/(\d{2})\/(\d{2})\/(\d{2})-(\d{2})-(\d{2})(?:\.mp4)?$/;
const RAPTOR_FILENAME = /^%Y-%m-%d\/(?:%H\/)?%H-%M-%S(?:\.mp4)?$/i;
/** `_tag` names a further track recorded alongside, such as `_R` for a rear camera. */
const RAPTOR_PATH =
  /(?:^|\/)(\d{4})-(\d{2})-(\d{2})\/(?:\d{2}\/)?(\d{2})-(\d{2})-(\d{2})(_[A-Za-z0-9]+)?(?:\.mp4)?$/;
const HOUR_DIRECTORY = /(?:^|\/)\d{4}-\d{2}-\d{2}\/\d{2}\/?$/;

/**
 * The two recording trees Thingino ships, named for the recorder that writes
 * each -- which is what `backend.name` reports: Prudynt on the stable `ciao`
 * branch, Raptor on `master`. Anything else is a custom path we refuse.
 */
export type RecordingLayoutKind = 'prudynt-day' | 'raptor-day';

export class ThinginoLayoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ThinginoLayoutError';
  }
}

/**
 * Raptor reports its record root verbatim, so an absolute `device_path` is the
 * layout on a Raptor image and a custom path -- which we do not support -- on
 * any other. Only the agent's backend name tells those apart.
 */
export function recordingLayoutKind(
  filename: string | null | undefined,
  devicePath: string | null | undefined,
  backendName?: string | null,
): RecordingLayoutKind | null {
  const file = normalizeSetting(filename);
  const dir = normalizeSetting(devicePath);
  if (
    isRaptorBackend(backendName) &&
    isAbsoluteRecordRoot(devicePath) &&
    (!file || RAPTOR_FILENAME.test(file))
  ) {
    return 'raptor-day';
  }
  if (PRUDYNT_FILENAME.test(file) && PRUDYNT_DEVICE_PATH.test(dir))
    return 'prudynt-day';
  return null;
}

export function clipsRoot(mount: string, hostname: string): string {
  const trimmedMount = mount.replace(/\/+$/, '');
  const host = hostname.replace(/\/+$/, '').replace(/^\/+/, '');
  return `${trimmedMount}/${host}`;
}

export function raptorRecordRoot(recordRoot: string): string {
  return recordRoot.replace(/\/+$/, '');
}

export function dayDirectories(
  clipsRootPath: string,
  start: Date,
  end: Date,
  bufferSeconds: number = BUFFER_SECONDS,
  datePattern = 'yyyy/MM/dd',
): string[] {
  const searchStart = new Date(start.getTime() - bufferSeconds * 1000);
  const cursor = new Date(
    searchStart.getFullYear(),
    searchStart.getMonth(),
    searchStart.getDate(),
  );
  const last = new Date(end.getFullYear(), end.getMonth(), end.getDate());

  const dirs: string[] = [];
  for (
    const d = new Date(cursor.getTime());
    d <= last;
    d.setDate(d.getDate() + 1)
  ) {
    dirs.push(`${clipsRootPath}/${format(d, datePattern)}`);
  }
  return dirs;
}

export function raptorDayDirectories(
  recordRootPath: string,
  start: Date,
  end: Date,
  bufferSeconds: number = BUFFER_SECONDS,
): string[] {
  return dayDirectories(
    raptorRecordRoot(recordRootPath),
    start,
    end,
    bufferSeconds,
    'yyyy-MM-dd',
  );
}

/**
 * The hour directories a visit can draw segments from, oldest first:
 * `lookbackSeconds` before `start` through `end`, across a day boundary when
 * the window crosses one.
 */
export function raptorHourDirectories(
  recordRootPath: string,
  start: Date,
  end: Date,
  lookbackSeconds: number,
): string[] {
  const root = raptorRecordRoot(recordRootPath);
  const first = new Date(start.getTime() - lookbackSeconds * 1000);
  first.setMinutes(0, 0, 0);
  const dirs = new Set<string>();
  for (let at = first.getTime(); at <= end.getTime(); at += 3_600_000) {
    dirs.add(`${root}/${format(at, 'yyyy-MM-dd/HH')}`);
  }
  return [...dirs];
}

/** A listed day entry that is an hour directory rather than a segment. */
export function isRaptorHourDirectory(listedPath: string): boolean {
  return HOUR_DIRECTORY.test(listedPath);
}

/**
 * A segment of a track recorded alongside the main one (`16-59-00_R.mp4`
 * beside `16-59-00.mp4`). It covers the same time from another camera, so a
 * clip is stitched from the main track alone.
 */
export function isRaptorSideTrack(filePath: string): boolean {
  return filePath.match(RAPTOR_PATH)?.[7] !== undefined;
}

export function defaultClipDuration(
  kind: RecordingLayoutKind,
  reportedSeconds: number | null,
  observedSeconds: number | null = null,
): number {
  if (kind === 'raptor-day') {
    return observedSeconds ?? DEFAULT_RAPTOR_CLIP_DURATION_SECONDS;
  }
  return reportedSeconds ?? DEFAULT_CLIP_DURATION_SECONDS;
}

const RAPTOR_SECTION = /^\s*\[([^\]]+)\]/;
const RAPTOR_SETTING = /^\s*([A-Za-z0-9_]+)\s*=\s*([^#;]*)/;
const RAPTOR_TRUE = new Set(['true', 'yes', 'on', '1']);
const RAPTOR_FALSE = new Set(['false', 'no', 'off', '0']);

export interface RaptorRecordingConfig {
  segmentSeconds: number | null;
  /**
   * Null when the key is absent: rmr builds since 2026-11 then default to
   * hour directories and older ones have no such setting, so only the day
   * directory itself can say which layout it holds.
   */
  hourDirs: boolean | null;
}

/**
 * The `[recording]` settings cat-health reads from `/etc/raptor.conf`, whose
 * path the agent advertises at `config.backend.raw.config_path`.
 * `segment_seconds` overrides `segment_minutes` when nonzero; a commented-out
 * key means the recorder falls back to its own default, so it reads as absent.
 */
export function parseRaptorRecordingConfig(
  conf: string,
): RaptorRecordingConfig {
  let section = '';
  let minutes: number | null = null;
  let seconds: number | null = null;
  let hourDirs: boolean | null = null;
  for (const line of conf.split('\n')) {
    const heading = line.match(RAPTOR_SECTION);
    if (heading) {
      section = heading[1].trim().toLowerCase();
      continue;
    }
    if (section !== 'recording' || /^\s*[#;]/.test(line)) continue;
    const setting = line.match(RAPTOR_SETTING);
    if (!setting) continue;
    const raw = setting[2].trim().toLowerCase();
    if (setting[1] === 'hour_dirs') {
      if (RAPTOR_TRUE.has(raw)) hourDirs = true;
      if (RAPTOR_FALSE.has(raw)) hourDirs = false;
      continue;
    }
    const value = Number(raw);
    if (!Number.isFinite(value)) continue;
    if (setting[1] === 'segment_minutes') minutes = value;
    if (setting[1] === 'segment_seconds') seconds = value;
  }
  return { segmentSeconds: segmentSeconds(seconds, minutes), hourDirs };
}

function segmentSeconds(
  seconds: number | null,
  minutes: number | null,
): number | null {
  if (seconds != null && seconds > 0) return seconds;
  if (minutes != null && minutes > 0) return minutes * 60;
  return null;
}

/**
 * Parses Prudynt `.../YYYY/MM/DD/HH-MM-SS.mp4` or Raptor
 * `.../YYYY-MM-DD/[HH/]HH-MM-SS[_tag].mp4` in local time. 0 means "not a clip".
 */
export function filenameToEpoch(filePath: string): number {
  const raptor = filePath.match(RAPTOR_PATH);
  if (raptor) {
    return localEpoch(
      raptor[1],
      raptor[2],
      raptor[3],
      raptor[4],
      raptor[5],
      raptor[6],
    );
  }

  const prudynt = filePath.match(PRUDYNT_PATH);
  if (prudynt) {
    return localEpoch(
      prudynt[1],
      prudynt[2],
      prudynt[3],
      prudynt[4],
      prudynt[5],
      prudynt[6],
    );
  }

  return 0;
}

export function filesOverlappingWindow(
  filePaths: string[],
  start: Date,
  end: Date,
  clipDurationSeconds: number,
  bufferSeconds: number = BUFFER_SECONDS,
  kind: RecordingLayoutKind | null = null,
): string[] {
  const startEpoch = Math.floor(start.getTime() / 1000);
  const endEpoch = Math.floor(end.getTime() / 1000);
  const extendedStart = startEpoch - bufferSeconds;
  const dated = filePaths
    .filter((filePath) => kind !== 'raptor-day' || !isRaptorSideTrack(filePath))
    .map((filePath) => ({ filePath, start: filenameToEpoch(filePath) }))
    .filter((row) => row.start !== 0)
    .sort((a, b) => a.start - b.start || a.filePath.localeCompare(b.filePath));

  const matched: string[] = [];
  for (let index = 0; index < dated.length; index++) {
    const row = dated[index];
    const nextStart = dated[index + 1]?.start ?? null;
    const duration =
      kind === 'raptor-day'
        ? inferredClipDuration(row.start, nextStart, clipDurationSeconds)
        : clipDurationSeconds;
    const fileEnd = row.start + duration;
    if (row.start < endEpoch && fileEnd > extendedStart) {
      matched.push(row.filePath);
    }
  }
  return matched;
}

/**
 * Adjacent-file delta when it looks like a rotation, otherwise the default.
 *
 * Raptor only, because it is the one recorder that never reports its rotation.
 * Prudynt reports a real `duration`, so a larger gap in its tree is a recorder
 * dropout rather than a longer clip; stretching one to reach the next would
 * make a clip that already ended look like it covers the visit, and it would
 * then become `files[0]` and throw off the `-ss` offset `processVideo`
 * measures from it.
 */
export function inferredClipDuration(
  fileStart: number,
  nextFileStart: number | null,
  defaultDurationSeconds: number,
): number {
  if (nextFileStart == null) return defaultDurationSeconds;
  const delta = nextFileStart - fileStart;
  if (delta > 0 && delta <= defaultDurationSeconds * 2) return delta;
  return defaultDurationSeconds;
}

export function joinListedFile(directory: string, name: string): string {
  if (name.startsWith('/')) return name;
  return `${directory.replace(/\/+$/, '')}/${name}`;
}

function isAbsoluteRecordRoot(value: string | null | undefined): boolean {
  if (value == null) return false;
  return value.trim().startsWith('/');
}

function isRaptorBackend(name: string | null | undefined): boolean {
  return typeof name === 'string' && name.trim().toLowerCase() === 'raptor';
}

function localEpoch(
  year: string,
  month: string,
  day: string,
  hour: string,
  minute: string,
  second: string,
): number {
  const date = new Date(
    parseInt(year, 10),
    parseInt(month, 10) - 1,
    parseInt(day, 10),
    parseInt(hour, 10),
    parseInt(minute, 10),
    parseInt(second, 10),
  );
  return Math.floor(date.getTime() / 1000);
}

function normalizeSetting(value: string | null | undefined): string {
  if (value == null) return '';
  return value.trim().replace(/^\/+/, '').replace(/\/+$/, '');
}
