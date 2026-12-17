import type { DeviceSignal, PetKitDeviceState } from 'shared';
import type { LitterState } from '../../../../lib/petkit/types/litter.ts';
import { isCameraLitter } from '../../../../lib/petkit/index.ts';
import { PetKitDeviceController } from './PetKitDeviceController.ts';
import { resolvePetInTime } from './occupancy.ts';
import { litterSignals } from './petKitSignals.ts';

export class LitterController extends PetKitDeviceController<LitterState> {
  protected configLabel(): string {
    return 'PetKit litter configuration';
  }

  protected hasCameraModel(deviceType: string): boolean {
    return isCameraLitter(deviceType);
  }

  protected createEmptyState(): PetKitDeviceState {
    return {
      provider: 'petkit',
      hasCamera: this.hasCamera(),
      deviceType: this.deviceType(),
      petInTime: null,
    };
  }

  protected buildWireState(state: LitterState): PetKitDeviceState {
    return {
      provider: 'petkit',
      hasCamera: this.hasCamera(),
      deviceType: this.deviceType(),
      petInTime: resolvePetInTime(state),
      lastRefreshedAt: new Date().toISOString(),
    };
  }

  protected detailSignals(state: LitterState): DeviceSignal[] {
    return litterSignals(this.deviceType(), state);
  }
}
