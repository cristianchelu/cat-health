import type { DeviceStatus } from 'shared';
import { requireWithSchema } from 'shared';
import type { Camera, ProviderDeps, Device } from '../../types.ts';
import { type Static, Type } from '@fastify/type-provider-typebox';
import { readBodyWithin } from '../../../../helpers/boundedFetch.ts';

/**
 * Bounds on one snapshot request. The preview poller shares a single fetch
 * per camera, so one that never finishes would freeze that camera's preview.
 */
const SNAPSHOT_TIMEOUT_MS = 15_000;
/** Well above a 4K JPEG; a body past this is not a frame. */
const SNAPSHOT_MAX_BYTES = 20_000_000;

export const CameraConfigSchema = Type.Object({
  snapshotUrl: Type.String(),
  snapshotAuth: Type.Optional(Type.String()),
});
export type CameraConfig = Static<typeof CameraConfigSchema>;

export class CameraDeviceController implements Camera {
  readonly deviceId: number;
  private config: CameraConfig;
  private status: DeviceStatus = 'unknown';
  private device: Device;
  protected deps: ProviderDeps;

  constructor(device: Device, deps: ProviderDeps) {
    this.device = device;
    this.deps = deps;
    this.deviceId = device.id;

    this.config = requireWithSchema(
      CameraConfigSchema,
      device.config,
      'camera configuration',
    );

    // If snapshotUrl contains credentials, extract them and clean the URL
    try {
      const url = new URL(this.config.snapshotUrl);
      if (url.username || url.password) {
        if (!this.config.snapshotAuth) {
          this.config.snapshotAuth = `${decodeURIComponent(url.username)}:${decodeURIComponent(url.password)}`;
        }
        url.username = '';
        url.password = '';
        this.config.snapshotUrl = url.toString();
      }
    } catch {
      // Ignore invalid URLs, they will fail later
    }
  }

  async connect(): Promise<void> {
    this.status = 'online';
    if (this.deviceId !== 0) {
      this.deps.presence.reportOnline(this.deviceId);
    }
  }

  async disconnect(): Promise<void> {
    this.status = 'offline';
    if (this.deviceId !== 0) {
      this.deps.presence.reportOffline(this.deviceId);
    }
  }

  getStatus() {
    return this.status;
  }

  async getSnapshotBuffer(): Promise<Buffer> {
    if (!this.config.snapshotUrl) {
      throw new Error(
        `No snapshot URL configured for camera ${this.device.name}`,
      );
    }

    try {
      const headers = this.config.snapshotAuth
        ? {
            Authorization: `Basic ${Buffer.from(this.config.snapshotAuth).toString('base64')}`,
          }
        : undefined;

      const response = await fetch(this.config.snapshotUrl, {
        headers,
        signal: AbortSignal.timeout(SNAPSHOT_TIMEOUT_MS),
      });

      if (!response.ok) {
        throw new Error(`Failed to fetch snapshot: ${response.statusText}`);
      }

      const buffer = await readBodyWithin(response, SNAPSHOT_MAX_BYTES);
      if (this.deviceId !== 0) {
        this.deps.presence.recordActivity(this.deviceId);
      }
      this.deps.onSnapshotBuffer?.(this.deviceId, buffer);
      return buffer;
    } catch (error) {
      console.error(
        `Error fetching snapshot for camera ${this.device.name}:`,
        error,
      );
      throw error;
    }
  }
}
