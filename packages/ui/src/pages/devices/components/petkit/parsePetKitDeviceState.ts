import {
  parseWithSchema,
  PetKitDeviceStateSchema,
  type PetKitDeviceState,
} from 'shared';

export function parsePetKitDeviceState(
  state: unknown,
): PetKitDeviceState | undefined {
  return parseWithSchema(PetKitDeviceStateSchema, state);
}
