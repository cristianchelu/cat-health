import type { DeviceSignal, PetKitDeviceState } from 'shared';
import type { FeederState } from '../../../../lib/petkit/types/feeder.ts';
import { isCameraFeeder } from '../../../../lib/petkit/index.ts';
import { PetKitDeviceController } from './PetKitDeviceController.ts';
import { feederSignals } from './petKitSignals.ts';

export class FeederController extends PetKitDeviceController<FeederState> {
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
