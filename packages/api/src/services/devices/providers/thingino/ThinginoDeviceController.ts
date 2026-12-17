import * as fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  DEVICE_SIGNAL_KEYS,
  requireWithSchema,
  type DeviceSignal,
  type DeviceStatus,
  type EventType,
  isRecord,
  ThinginoConfigSchema,
  type ThinginoConfig,
} from 'shared';
import type { MediaManager } from '../../../media/MediaManager.ts';
import type { DevicePresence } from '../../DevicePresence.ts';
import type {
  Camera,
  Device,
  ProviderDeps,
  RecordingResult,
  RecordingSource,
} from '../../types.ts';
import {
  flagSignal,
  percentSignal,
  statusSignal,
  unknownSignal,
} from '../../signalBuilders.ts';
import {
  ThinginoHttpClient,
  ThinginoHttpError,
  isJpegBuffer,
  parseFileManagerNames,
  unwrapAgentValue,
} from './ThinginoHttpClient.ts';
import {
  BUFFER_SECONDS,
  ThinginoLayoutError,
  clipsRoot,
  dayDirectories,
  defaultClipDuration,
  filenameToEpoch,
  filesOverlappingWindow,
  joinListedFile,
  isRaptorHourDirectory,
  parseRaptorRecordingConfig,
  raptorDayDirectories,
  raptorHourDirectories,
  type RaptorRecordingConfig,
  recordingLayoutKind,
} from './thinginoLayout.ts';
import { concatAndTrim, normalizeSegment } from './thinginoVideo.ts';
import { StreamerHealth, parseStreamerRunning } from './thinginoStreamer.ts';

const FILE_MANAGER_PATH = '/x/tool-file-manager.cgi';
const RECORD_TOOL_PATH = '/x/tool-record.cgi';
const SNAPSHOT_PATHS = ['/x/ch0.jpg', '/x/dl0.jpg'] as const;
/** Sub-stream first: a frame that proves the streamer runs at an eighth of the main JPEG's size. */
const VIDEO_PROBE_PATHS = [
  '/x/ch1.jpg',
  '/x/dl1.jpg',
  ...SNAPSHOT_PATHS,
] as const;
/** Served by uhttpd without running a script, so it costs the camera nothing. */
const REACH_PATH = '/index.html';
const HEARTBEAT_INTERVAL_MS = 10_000;
const HEARTBEAT_TIMEOUT_MS = 4_000;
const HEARTBEAT_MISS_LIMIT = 2;
/**
 * Each agent request runs a shell adapter that spawns hundreds of processes on
 * the camera, and an aborted one leaves two files in its RAM-backed /tmp. A
 * beat therefore makes one request, and reaches the agent only every ten
 * minutes or to ask why a frame came back empty.
 */
const RUNTIME_REFRESH_PINGS = 60;
/** A beat probes the video once a minute without a frame, and every beat of a fault. */
const VIDEO_PROBE_PINGS = 6;
/** `runtime/all` is slower than `/device`, and aborting it is what leaks. */
const RUNTIME_TIMEOUT_MS = 8_000;
const VIDEO_FAULT_HEARTBEAT_MS = 30_000;
const EMPTY_SNAPSHOT = 'Camera snapshot was empty';
const STREAMER_DOWN = "Camera's video streamer is not running";

interface CachedStorage {
  recordingEnabled: boolean;
  recorderActive: boolean;
  durationSeconds: number | null;
  mount: string | null;
  usedBytes: number | null;
  totalBytes: number | null;
}

interface RuntimeRecording {
  active: boolean;
  autostart: boolean;
}

interface RecordingLayout {
  hostname: string;
  mount: string | null;
  filename: string | null;
  devicePath: string | null;
  durationSeconds: number | null;
  autostart: boolean;
  /** Agent `backend.name`; null when only the record-tool fallback answered. */
  backendName: string | null;
  /** `backend.raw.config_path` -- where the recorder keeps its own config. */
  backendConfigPath: string | null;
}

/** The parts of `ProviderDeps` a camera reaches. */
export interface ThinginoControllerDeps {
  presence: Pick<
    DevicePresence,
    'reportOnline' | 'reportOffline' | 'recordActivity'
  >;
  mediaManager: Pick<MediaManager, 'createPendingMedia'>;
  logger: Pick<Console, 'warn' | 'info'>;
  onSnapshotBuffer?: ProviderDeps['onSnapshotBuffer'];
}

export class ThinginoDeviceController implements Camera, RecordingSource {
  readonly deviceId: number;
  private readonly deps: ThinginoControllerDeps;
  private readonly config: ThinginoConfig;
  private readonly client: ThinginoHttpClient;
  private status: DeviceStatus = 'unknown';
  private cachedStorage: CachedStorage | null = null;
  private heartbeatTimer: ReturnType<typeof setTimeout> | null = null;
  private heartbeatEnabled = false;
  private heartbeatBusy = false;
  private heartbeatMisses = 0;
  private pingsSinceRuntime = 0;
  private pingsSinceFrame = 0;
  private runtimeRequested = false;
  private readonly streamer = new StreamerHealth();
  private loggedVideoFault = false;

  constructor(
    device: Device,
    deps: ThinginoControllerDeps,
    client?: ThinginoHttpClient,
  ) {
    this.deps = deps;
    this.deviceId = device.id;
    this.config = requireWithSchema(
      ThinginoConfigSchema,
      device.config,
      'Thingino configuration',
    );
    const origin = this.config.origin.replace(/\/+$/, '');
    this.client = client ?? new ThinginoHttpClient(origin, this.config.token);
  }

  async connect(): Promise<void> {
    try {
      await this.refreshStorage();
      this.status = 'online';
      this.markReachable();
      if (this.deviceId !== 0) {
        this.deps.presence.reportOnline(this.deviceId);
      }
    } catch (error) {
      this.status = 'error';
      if (this.deviceId !== 0) {
        this.deps.presence.reportOffline(this.deviceId);
      }
      throw error;
    } finally {
      this.startHeartbeat();
    }
  }

  async disconnect(): Promise<void> {
    this.stopHeartbeat();
    this.status = 'offline';
    if (this.deviceId !== 0) {
      this.deps.presence.reportOffline(this.deviceId);
    }
  }

  getStatus(): DeviceStatus {
    return this.status;
  }

  private markReachable(): void {
    this.heartbeatMisses = 0;
    if (this.heartbeatEnabled) {
      this.scheduleHeartbeat();
    }
  }

  private startHeartbeat(): void {
    this.heartbeatEnabled = true;
    this.scheduleHeartbeat();
  }

  private scheduleHeartbeat(): void {
    this.clearHeartbeatTimer();
    this.heartbeatTimer = setTimeout(
      () => {
        void this.tickHeartbeat();
      },
      this.streamer.faulted ? VIDEO_FAULT_HEARTBEAT_MS : HEARTBEAT_INTERVAL_MS,
    );
  }

  private stopHeartbeat(): void {
    this.heartbeatEnabled = false;
    this.clearHeartbeatTimer();
  }

  private clearHeartbeatTimer(): void {
    if (this.heartbeatTimer != null) {
      clearTimeout(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private async tickHeartbeat(): Promise<void> {
    try {
      if (this.heartbeatEnabled && !this.heartbeatBusy) {
        await this.pingCamera();
      }
    } finally {
      if (this.heartbeatEnabled) {
        this.scheduleHeartbeat();
      }
    }
  }

  private async pingCamera(): Promise<void> {
    this.heartbeatBusy = true;
    try {
      this.pingsSinceRuntime += 1;
      this.pingsSinceFrame += 1;
      const probe = this.nextProbe();
      if (probe === 'runtime') {
        await this.readRuntime();
      } else if (probe === 'video') {
        await this.probeVideo();
      } else {
        await this.probeReach();
      }
      if (!this.heartbeatEnabled) return;
      this.heartbeatMisses = 0;
      if (this.status !== 'online') {
        try {
          await this.refreshStorage();
        } catch {
          /* identity ping already succeeded */
        }
        this.status = 'online';
        if (this.deviceId !== 0) {
          this.deps.presence.reportOnline(this.deviceId);
        }
      } else if (this.deviceId !== 0) {
        this.deps.presence.recordActivity(this.deviceId);
      }
    } catch {
      if (!this.heartbeatEnabled) return;
      this.heartbeatMisses += 1;
      if (
        this.heartbeatMisses >= HEARTBEAT_MISS_LIMIT &&
        this.status !== 'offline'
      ) {
        this.status = 'offline';
        if (this.deviceId !== 0) {
          this.deps.presence.reportOffline(this.deviceId);
        }
      }
    } finally {
      this.heartbeatBusy = false;
    }
  }

  getSignals(): DeviceSignal[] {
    const videoFault = this.streamer.faulted;
    const faults = videoFault
      ? [
          flagSignal(
            { key: DEVICE_SIGNAL_KEYS.VIDEO_FAULT, icon: 'alert' },
            true,
          ),
        ]
      : [];
    const storage = this.cachedStorage;
    // The agent keeps reporting its last recorder state after the streamer
    // dies, so a faulted camera's recording reads as unknown.
    const unknownRecording = unknownSignal({
      key: DEVICE_SIGNAL_KEYS.RECORDING,
      icon: 'camera',
      category: 'drawer',
    });
    if (!storage) {
      return [
        ...faults,
        unknownSignal({ key: DEVICE_SIGNAL_KEYS.STORAGE, icon: 'scale' }),
        unknownRecording,
      ];
    }

    const usedPercent =
      storage.usedBytes != null &&
      storage.totalBytes != null &&
      storage.totalBytes > 0
        ? Math.round((storage.usedBytes / storage.totalBytes) * 100)
        : null;

    const recordingKey = storage.recorderActive
      ? 'devices.signals.values.recording_on'
      : storage.recordingEnabled
        ? 'devices.signals.values.recording_idle'
        : 'devices.signals.values.recording_off';

    return [
      ...faults,
      usedPercent != null
        ? percentSignal(
            { key: DEVICE_SIGNAL_KEYS.STORAGE, icon: 'scale' },
            usedPercent,
          )
        : unknownSignal({ key: DEVICE_SIGNAL_KEYS.STORAGE, icon: 'scale' }),
      videoFault
        ? unknownRecording
        : statusSignal(
            {
              key: DEVICE_SIGNAL_KEYS.RECORDING,
              icon: 'camera',
              category: 'drawer',
            },
            recordingKey,
            false,
          ),
    ];
  }

  async getSnapshotBuffer(): Promise<Buffer> {
    const buffer = await this.getCgiSnapshotBuffer(SNAPSHOT_PATHS);
    this.noteFrame(buffer);
    if (!buffer) {
      throw new Error(
        this.streamer.reportedDown ? STREAMER_DOWN : EMPTY_SNAPSHOT,
      );
    }
    this.markReachable();
    if (this.deviceId !== 0) {
      this.deps.presence.recordActivity(this.deviceId);
    }
    this.deps.onSnapshotBuffer?.(this.deviceId, buffer);
    return buffer;
  }

  /**
   * The first JPEG either path serves, or null when a path answered with no
   * picture. A path that is missing or unavailable falls through to the next,
   * and its error is thrown only when no path answered at all.
   */
  private async getCgiSnapshotBuffer(
    paths: readonly string[],
  ): Promise<Buffer | null> {
    let unavailable: ThinginoHttpError | null = null;
    let answeredEmpty = false;
    for (const snapshotPath of paths) {
      try {
        const buffer = await this.client.getBuffer(snapshotPath);
        if (isJpegBuffer(buffer)) return buffer;
        answeredEmpty = true;
      } catch (error) {
        if (
          error instanceof ThinginoHttpError &&
          (error.status === 404 || error.status === 503)
        ) {
          unavailable ??= error;
          continue;
        }
        throw error;
      }
    }
    if (unavailable && !answeredEmpty) throw unavailable;
    return null;
  }

  async fetchRecording(options: {
    startTime: Date;
    endTime: Date;
    eventType: EventType;
    transforms?: {
      crop?: { left: number; top: number; width: number; height: number };
      rotate?: number;
    };
  }): Promise<RecordingResult> {
    void options.eventType;
    void options.transforms;

    const startEpoch = Math.floor(options.startTime.getTime() / 1000);
    const endEpoch = Math.floor(options.endTime.getTime() / 1000);
    if (startEpoch >= endEpoch) {
      throw new Error('Start time must be before end time');
    }

    const layout = await this.readRecordingLayout();
    if (!layout.filename && !layout.devicePath && !layout.mount) {
      throw new Error('Camera did not report its recording configuration');
    }
    const kind = recordingLayoutKind(
      layout.filename,
      layout.devicePath,
      layout.backendName,
    );
    if (kind == null) {
      throw new ThinginoLayoutError(
        "cat-health only supports Thingino's default recording path",
      );
    }
    // `raptor-day` already implies an absolute record root; the other two
    // layouts are built from the mount, so that has to be there.
    if (kind !== 'raptor-day' && !layout.mount) {
      throw new Error('Camera recording mount is not set');
    }

    const pendingMedia = await this.deps.mediaManager.createPendingMedia(
      'mp4',
      {},
    );
    const tempDir = path.join(
      os.tmpdir(),
      `thingino_${this.deviceId}_${Date.now()}`,
    );

    try {
      await fs.mkdir(tempDir, { recursive: true });

      // Prudynt reports `duration`; Raptor reports only the motion-clip knob,
      // so its 24/7 rotation comes from the recorder's own config file.
      const raptor =
        kind === 'raptor-day'
          ? await this.readRaptorRecordingConfig(layout.backendConfigPath)
          : null;
      const duration = defaultClipDuration(
        kind,
        layout.durationSeconds,
        raptor?.segmentSeconds ?? null,
      );
      const listed = raptor
        ? await this.listRaptorFiles(
            layout.devicePath ?? '',
            options.startTime,
            options.endTime,
            duration,
            raptor.hourDirs,
          )
        : await this.listPrudyntFiles(
            clipsRoot(layout.mount ?? '', layout.hostname),
            options.startTime,
            options.endTime,
          );
      const relevantFiles = filesOverlappingWindow(
        listed,
        options.startTime,
        options.endTime,
        duration,
        BUFFER_SECONDS,
        kind,
      );
      if (relevantFiles.length === 0) {
        throw new Error(
          this.streamer.reportedDown
            ? `No recording files found that overlap with the time range: ${STREAMER_DOWN}`
            : 'No recording files found that overlap with the time range',
        );
      }

      const localNames = await this.downloadFiles(relevantFiles, tempDir);
      await this.processVideo(
        relevantFiles,
        localNames,
        tempDir,
        pendingMedia.path,
        startEpoch,
        endEpoch,
      );

      if (this.deviceId !== 0) {
        this.deps.presence.recordActivity(this.deviceId);
      }
      this.markReachable();

      return {
        type: 'local',
        pendingMedia,
        mimeType: 'video/mp4',
      };
    } catch (error) {
      await pendingMedia.cleanup().catch(() => {});
      throw error;
    } finally {
      try {
        await fs.rm(tempDir, { recursive: true, force: true });
      } catch {
        /* ignore */
      }
    }
  }

  private async refreshStorage(): Promise<CachedStorage> {
    const [layout, runtimeAll] = await Promise.all([
      this.readRecordingLayout(),
      this.agentSetting('runtime/all'),
    ]);
    const fromAll = parseRuntimeAll(runtimeAll);
    const runtimeStorage = fromAll.storage ?? (await this.readRuntimeStorage());
    const runtimeRecording =
      fromAll.recording ?? (await this.readRuntimeRecording());

    const cached: CachedStorage = {
      recordingEnabled: layout.autostart || runtimeRecording.autostart,
      recorderActive: runtimeRecording.active,
      durationSeconds: layout.durationSeconds,
      mount: layout.mount,
      usedBytes: runtimeStorage.usedBytes,
      totalBytes: runtimeStorage.totalBytes,
    };
    this.cachedStorage = cached;
    this.pingsSinceRuntime = 0;
    this.runtimeRequested = false;
    this.streamer.report(fromAll.streamerRunning);
    this.noteVideoHealth();
    this.status = 'online';
    this.markReachable();
    if (this.deviceId !== 0) {
      this.deps.presence.recordActivity(this.deviceId);
    }
    return cached;
  }

  /** What this beat asks the camera; `RUNTIME_REFRESH_PINGS` says why only one. */
  private nextProbe(): 'runtime' | 'video' | 'reach' {
    if (
      this.runtimeRequested ||
      this.pingsSinceRuntime >= RUNTIME_REFRESH_PINGS
    ) {
      return 'runtime';
    }
    if (this.streamer.faulted || this.pingsSinceFrame >= VIDEO_PROBE_PINGS) {
      return 'video';
    }
    return 'reach';
  }

  /** Any HTTP answer proves the camera is up; only a failed request is a miss. */
  private async probeReach(): Promise<void> {
    try {
      await this.client.getBuffer(REACH_PATH, undefined, HEARTBEAT_TIMEOUT_MS);
    } catch (error) {
      if (error instanceof ThinginoHttpError) return;
      throw error;
    }
  }

  /**
   * A 503 is the streamer failing to hand over a frame, so it counts as an
   * empty one. A camera with no snapshot script says nothing about its video.
   */
  private async probeVideo(): Promise<void> {
    this.pingsSinceFrame = 0;
    let frame: Buffer | null;
    try {
      frame = await this.getCgiSnapshotBuffer(VIDEO_PROBE_PATHS);
    } catch (error) {
      if (!(error instanceof ThinginoHttpError)) throw error;
      if (error.status !== 503) return;
      frame = null;
    }
    this.noteFrame(frame);
  }

  /** The first empty frame of a run asks the agent why on the next beat. */
  private noteFrame(frame: Buffer | null): void {
    if (frame) {
      this.streamer.frame();
      this.pingsSinceFrame = 0;
    } else if (this.streamer.emptyFrame()) {
      this.runtimeRequested = true;
    }
    this.noteVideoHealth();
  }

  /** Re-reads storage use, recorder state and whether the streamer runs. */
  private async readRuntime(): Promise<void> {
    const fromAll = parseRuntimeAll(
      await this.agentSetting('runtime/all', RUNTIME_TIMEOUT_MS),
    );
    this.pingsSinceRuntime = 0;
    this.runtimeRequested = false;
    if (this.cachedStorage) {
      this.cachedStorage = {
        ...this.cachedStorage,
        ...(fromAll.storage ?? {}),
        recorderActive:
          fromAll.recording?.active ?? this.cachedStorage.recorderActive,
      };
    }
    this.streamer.report(fromAll.streamerRunning);
    this.noteVideoHealth();
  }

  /** Logs a change in video health once, not once per failed frame. */
  private noteVideoHealth(): void {
    const faulted = this.streamer.faulted;
    if (faulted === this.loggedVideoFault) return;
    this.loggedVideoFault = faulted;
    if (faulted) {
      this.deps.logger.warn(
        `[Thingino] camera ${this.deviceId}: video streamer is not running; snapshots and recordings are unavailable`,
      );
    } else {
      this.deps.logger.info(
        `[Thingino] camera ${this.deviceId}: video streamer is running again`,
      );
    }
  }

  private async readRecordingLayout(): Promise<RecordingLayout> {
    const [device, config] = await Promise.all([
      this.agentSetting('device'),
      this.agentSetting('config'),
    ]);
    const hostname = stringSetting(objectField(device, 'hostname')) || 'camera';
    const backend = objectField(config, 'backend');
    const backendName = stringSetting(objectField(backend, 'name'));
    const backendConfigPath = stringSetting(
      objectField(objectField(backend, 'raw'), 'config_path'),
    );
    const fromConfig = parseAgentConfigStorage(config);
    if (fromConfig) {
      return { hostname, backendName, backendConfigPath, ...fromConfig };
    }
    const fallback = await this.readRecordToolFallback();
    return {
      hostname,
      backendName,
      backendConfigPath,
      mount: fallback?.mount ?? null,
      filename: fallback?.filename ?? null,
      devicePath: fallback?.devicePath ?? null,
      durationSeconds: fallback?.durationSeconds ?? null,
      autostart: fallback?.autostart ?? false,
    };
  }

  /** Modern images answer this with an HTML redirect, so a miss is expected. */
  private async readRecordToolFallback(): Promise<Omit<
    RecordingLayout,
    'hostname' | 'backendName' | 'backendConfigPath'
  > | null> {
    try {
      const recorder = await this.client.getJson(RECORD_TOOL_PATH);
      const parsed = parseRecordTool(recorder);
      if (!parsed.mount && !parsed.filename && !parsed.devicePath) {
        return null;
      }
      return parsed;
    } catch {
      return null;
    }
  }

  private async readRuntimeStorage(): Promise<{
    usedBytes: number | null;
    totalBytes: number | null;
  }> {
    const payload = await this.agentSetting('runtime/storage');
    return parseRuntimeStoragePayload(payload);
  }

  private async readRuntimeRecording(): Promise<RuntimeRecording> {
    const payload = await this.agentSetting('runtime/recording');
    return parseRuntimeRecording(payload);
  }

  private async listPrudyntFiles(
    root: string,
    start: Date,
    end: Date,
  ): Promise<string[]> {
    const listed: string[] = [];
    for (const dir of dayDirectories(root, start, end, BUFFER_SECONDS)) {
      listed.push(...(await this.listDirectoryFiles(dir)));
    }
    return listed;
  }

  /**
   * Segments under a Raptor record root, flat in the day directory or one
   * level down in hour directories. An explicit `hour_dirs` picks one; without
   * it the day listing decides, and a day upgraded mid-way holds both.
   */
  private async listRaptorFiles(
    recordRoot: string,
    start: Date,
    end: Date,
    clipDurationSeconds: number,
    hourDirs: boolean | null,
  ): Promise<string[]> {
    const lookback = BUFFER_SECONDS + clipDurationSeconds;
    const hours = raptorHourDirectories(recordRoot, start, end, lookback);
    const listed: string[] = [];
    if (hourDirs === true) {
      for (const hour of hours) {
        listed.push(...(await this.listDirectoryFiles(hour)));
      }
      return listed;
    }
    for (const day of raptorDayDirectories(recordRoot, start, end, lookback)) {
      const entries = await this.listDirectoryFiles(day);
      listed.push(...entries.filter((entry) => !isRaptorHourDirectory(entry)));
      if (hourDirs === false) continue;
      const wanted = entries
        .map((entry) => entry.replace(/\/+$/, ''))
        .filter(
          (entry) => isRaptorHourDirectory(entry) && hours.includes(entry),
        )
        .sort();
      for (const hour of wanted) {
        listed.push(...(await this.listDirectoryFiles(hour)));
      }
    }
    return listed;
  }

  /** A missing or unreadable recorder config just means "use the defaults". */
  private async readRaptorRecordingConfig(
    configPath: string | null,
  ): Promise<RaptorRecordingConfig> {
    const unknown: RaptorRecordingConfig = {
      segmentSeconds: null,
      hourDirs: null,
    };
    if (!configPath) return unknown;
    try {
      const buffer = await this.client.getBuffer(FILE_MANAGER_PATH, {
        dl: configPath,
      });
      return parseRaptorRecordingConfig(buffer.toString('utf8'));
    } catch {
      return unknown;
    }
  }

  private async listDirectoryFiles(directory: string): Promise<string[]> {
    try {
      const payload = await this.client.getJson(FILE_MANAGER_PATH, {
        cd: directory,
      });
      return parseFileManagerNames(payload).map((name) =>
        joinListedFile(directory, name),
      );
    } catch (error) {
      if (error instanceof ThinginoHttpError && error.status === 404) {
        return [];
      }
      throw error;
    }
  }

  private async downloadFiles(
    files: string[],
    tempDir: string,
  ): Promise<string[]> {
    const localNames: string[] = [];
    for (const [index, file] of files.entries()) {
      const localName = `seg-${String(index).padStart(3, '0')}.mp4`;
      const localPath = path.join(tempDir, localName);
      await this.client.downloadToFile(
        FILE_MANAGER_PATH,
        { dl: file },
        localPath,
      );
      const stats = await fs.stat(localPath);
      if (stats.size === 0) {
        throw new Error(`Downloaded file is empty: ${path.basename(file)}`);
      }
      localNames.push(localName);
    }
    return localNames;
  }

  private async processVideo(
    files: string[],
    localNames: string[],
    tempDir: string,
    outputPath: string,
    startEpoch: number,
    endEpoch: number,
  ): Promise<void> {
    const normalized: string[] = [];
    for (const name of localNames) {
      const outName = `norm-${name}`;
      await normalizeSegment(tempDir, name, outName);
      normalized.push(outName);
    }

    const startTrim = Math.max(0, startEpoch - filenameToEpoch(files[0]));
    await concatAndTrim(
      tempDir,
      normalized,
      startTrim,
      endEpoch - startEpoch,
      outputPath,
    );
  }

  private async agentSetting(
    subpath: string,
    timeoutMs?: number,
  ): Promise<unknown> {
    const leaf = subpath.split('/').pop() ?? subpath;
    try {
      const payload = await this.client.getJson(
        this.client.agentPath(subpath),
        undefined,
        timeoutMs,
      );
      return unwrapAgentValue(payload, leaf);
    } catch (error) {
      if (error instanceof ThinginoHttpError && error.status === 404) {
        return null;
      }
      throw error;
    }
  }
}

function parseAgentConfigStorage(
  payload: unknown,
): Omit<
  RecordingLayout,
  'hostname' | 'backendName' | 'backendConfigPath'
> | null {
  const storage = objectField(payload, 'storage');
  if (!isRecord(storage)) return null;
  const devicePath = stringSetting(storage.device_path);
  const filename = stringSetting(storage.filename);
  const mount = stringSetting(storage.mount);
  if (!mount && !devicePath && !filename) return null;
  return {
    mount,
    filename,
    devicePath,
    durationSeconds: numberSetting(storage.duration),
    autostart: booleanSetting(storage.autostart),
  };
}

function parseRuntimeAll(payload: unknown): {
  storage: { usedBytes: number | null; totalBytes: number | null } | null;
  recording: RuntimeRecording | null;
  streamerRunning: boolean | null;
} {
  if (!isRecord(payload)) {
    return { storage: null, recording: null, streamerRunning: null };
  }
  return {
    streamerRunning: parseStreamerRunning(payload),
    storage:
      payload.storage === undefined
        ? null
        : parseRuntimeStoragePayload(payload.storage),
    recording:
      payload.recording === undefined
        ? null
        : parseRuntimeRecording(payload.recording),
  };
}

function parseRuntimeStoragePayload(payload: unknown): {
  usedBytes: number | null;
  totalBytes: number | null;
} {
  if (!isRecord(payload)) return { usedBytes: null, totalBytes: null };
  const record = payload;
  const usedKib = numberSetting(record.used_kib);
  const totalKib = numberSetting(record.total_kib);
  return {
    usedBytes:
      usedKib != null
        ? usedKib * 1024
        : numberSetting(record.used ?? record.used_bytes ?? record.size_used),
    totalBytes:
      totalKib != null
        ? totalKib * 1024
        : numberSetting(record.total ?? record.total_bytes ?? record.size),
  };
}

function parseRuntimeRecording(payload: unknown): RuntimeRecording {
  const empty: RuntimeRecording = { active: false, autostart: false };
  if (typeof payload === 'boolean') return { ...empty, active: payload };
  if (typeof payload === 'string') {
    return {
      ...empty,
      active:
        payload === 'recording' || payload === 'active' || payload === 'on',
    };
  }
  if (!isRecord(payload)) return empty;
  const record = payload;
  const state = record.state ?? record.status ?? record.recording;
  let active = false;
  if (typeof state === 'boolean') active = state;
  else if (typeof state === 'string') {
    active = state === 'recording' || state === 'active' || state === 'on';
  } else {
    active = booleanSetting(record.active ?? record.enabled);
  }
  return {
    active,
    autostart: booleanSetting(record.configured_autostart ?? record.autostart),
  };
}

function parseRecordTool(
  payload: unknown,
): Omit<RecordingLayout, 'hostname' | 'backendName' | 'backendConfigPath'> {
  const root = unwrapRecordTool(payload);
  const video = objectField(root, 'video');
  const videoRecord = isRecord(video) ? video : {};
  const mounts = objectField(root, 'mounts');
  const listedMount =
    Array.isArray(mounts) && typeof mounts[0] === 'string'
      ? stringSetting(mounts[0])
      : null;
  // Ciao leaves video.mount empty and puts the card in data.mounts.
  return {
    mount: stringSetting(videoRecord.mount) ?? listedMount,
    filename: stringSetting(videoRecord.filename),
    devicePath: stringSetting(videoRecord.device_path),
    durationSeconds: numberSetting(videoRecord.duration),
    autostart: booleanSetting(videoRecord.autostart),
  };
}

function unwrapRecordTool(payload: unknown): unknown {
  if (isRecord(payload) && payload.data && typeof payload.data === 'object') {
    return payload.data;
  }
  return payload;
}

function objectField(payload: unknown, key: string): unknown {
  return isRecord(payload) ? payload[key] : null;
}

function stringSetting(value: unknown): string | null {
  if (typeof value === 'string' && value.trim() !== '' && value !== 'null') {
    return value;
  }
  return null;
}

function numberSetting(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function booleanSetting(value: unknown): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  if (typeof value === 'string') {
    return value === 'true' || value === '1' || value === 'on';
  }
  return false;
}
