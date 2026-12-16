import { Type } from '@fastify/type-provider-typebox';
import Compile from 'typebox/compile';

import {
  PetLibroCloudDeviceSchema,
  PetLibroCloudPetSchema,
  PetLibroResponseEnvelopeSchema,
  PetLibroLoginResponseSchema,
  PetLibroDataRealInfoResponseSchema,
  PetLibroRealInfoResponseSchema,
  PetLibroWorkRecordDaySchema,
  PetLibroWorkRecordSchema,
} from './petlibroSchemas.ts';

export const ResponseEnvelopeCheck = Compile(PetLibroResponseEnvelopeSchema);
export const LoginResponseCheck = Compile(PetLibroLoginResponseSchema);
/** A list payload; an absent one arrives as `null` and reads as empty. */
export const ListResponseCheck = Compile(
  Type.Union([Type.Array(Type.Unknown()), Type.Null()]),
);
/** An empty data `realInfo` payload reads as no ratio. */
export const DataRealInfoResponseCheck = Compile(
  Type.Union([PetLibroDataRealInfoResponseSchema, Type.Null()]),
);

/** An empty `realInfo` payload reads as nothing known about the device. */
export const RealInfoResponseCheck = Compile(
  Type.Union([PetLibroRealInfoResponseSchema, Type.Null()]),
);

export const CloudDeviceCheck = Compile(PetLibroCloudDeviceSchema);
export const CloudPetCheck = Compile(PetLibroCloudPetSchema);
export const WorkRecordDayCheck = Compile(PetLibroWorkRecordDaySchema);
export const WorkRecordCheck = Compile(PetLibroWorkRecordSchema);
