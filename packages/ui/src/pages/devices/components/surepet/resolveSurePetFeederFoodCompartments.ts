import {
  DEFAULT_FOOD_COMPARTMENT_ID,
  parseWithSchema,
  SurePetBowlType,
  SurePetDeviceStateSchema,
  type GetDeviceResponseDTO,
} from 'shared';
import type { FeederFoodCompartmentDescriptor } from '../feederFoodCompartmentsRegistry';

export function resolveSurePetFeederFoodCompartments(
  device: GetDeviceResponseDTO,
): FeederFoodCompartmentDescriptor[] {
  const state = parseWithSchema(SurePetDeviceStateSchema, device.state);

  if (state?.bowl_type === SurePetBowlType.TWO_SMALL) {
    return [
      { id: '0', labelKey: 'devices.feeder.bowl_left' },
      { id: '1', labelKey: 'devices.feeder.bowl_right' },
    ];
  }

  return [
    {
      id: DEFAULT_FOOD_COMPARTMENT_ID,
      labelKey: 'devices.feeder.food_compartment_default',
    },
  ];
}
