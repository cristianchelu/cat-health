import type { DeviceSignal, PetKitDeviceState } from 'shared';
import type { FeederState } from '../../../../lib/petkit/types/feeder.ts';
import { isCameraFeeder } from '../../../../lib/petkit/index.ts';
import type { ControlSurface } from '../../control/types.ts';
import type { Device, ProviderDeps } from '../../types.ts';
import {
  createFeederControlSurface,
  type PetKitFeederWriter,
} from './feederControls.ts';
import type { PetKitLiveFeedDelegate } from './liveFeedDelegate.ts';
import { PetKitDeviceController } from './PetKitDeviceController.ts';
import { feederSignals } from './petKitSignals.ts';

/** The feeders whose controls `feederControls` knows. */
const CONTROLLED_MODELS: ReadonlySet<string> = new Set(['d4h', 'd4sh']);

export class FeederController extends PetKitDeviceController<FeederState> {
  private readonly controlSurface: ControlSurface | undefined;

  constructor(
    device: Device,
    deps: ProviderDeps,
    options?: {
      liveFeedDelegate?: PetKitLiveFeedDelegate;
      writer?: PetKitFeederWriter;
    },
  ) {
    super(device, deps, options);
    const writer = options?.writer;
    this.controlSurface =
      writer && CONTROLLED_MODELS.has(this.deviceType())
        ? createFeederControlSurface(
            () => ({ deviceType: this.deviceType(), detail: this.detail }),
            writer,
          )
        : undefined;
  }

  controls(): ControlSurface | undefined {
    return this.controlSurface;
  }

  protected configLabel(): string {
    return 'PetKit feeder configuration';
  }

  protected hasCameraModel(deviceType: string): boolean {
    return isCameraFeeder(deviceType);
  }

  protected createEmptyState(): PetKitDeviceState {
    return {
      provider: 'petkit',
      hasCamera: this.hasCamera(),
      deviceType: this.deviceType(),
      eating: null,
      feeding: null,
    };
  }

  protected buildWireState(state: FeederState): PetKitDeviceState {
    return {
      provider: 'petkit',
      hasCamera: this.hasCamera(),
      deviceType: this.deviceType(),
      eating: state.eating,
      feeding: state.feeding,
      lastRefreshedAt: new Date().toISOString(),
    };
  }

  protected detailSignals(state: FeederState): DeviceSignal[] {
    return feederSignals(this.deviceType(), state);
  }
}
