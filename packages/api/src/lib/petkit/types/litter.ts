import {
  keepValidItems,
  requireShape,
  type SkipItem,
} from '../../responseShape.ts';
import type { PetKitLitterMediaSubContent } from '../media/types.ts';
import {
  LitterDetailResponseCheck,
  LitterVisitRecordCheck,
  PetOutGraphEntryCheck,
  type LitterDetailWire,
  type LitterVisitRecordWire,
  type LitterWorkStateWire,
  type PetOutGraphEntryWire,
} from '../responseSchemas.ts';
import {
  readCloudPetId,
  readErrorCode,
  readRecordList,
} from '../utils/apiPayload.ts';

export interface LitterWorkState {
  petInTime: number | null;
  workMode: number | null;
  workProcess: number | null;
}

export interface LitterState {
  petInTime: number | null;
  cameraStatus: number | null;
  battery: number | null;
  workState: LitterWorkState | null;
  /** 0 offline, 1 on mains. */
  pim: number | null;
  sandLack: boolean | null;
  boxFull: boolean | null;
  /** 1 while the waste bin is in place, on a T5. */
  boxState: number | null;
  /** Days left on the N50 deodorizer, on a T5. */
  deodorantLeftDays: number | null;
  /** Days left on the N60 deodorizer, on a T6. */
  purificationLeftDays: number | null;
  /** The fault the box reports, or `null` when it reports none. */
  errorCode: string | null;
  wifiRssi: number | null;
}

/** A litter box's detail: the device it was asked for, and its state. */
export interface LitterDevice {
  id: number;
  state: LitterState;
}

export interface LitterVisitContent {
  timeIn: number | null;
  timeOut: number | null;
  petWeight: number | null;
}

export interface LitterVisitRecord {
  eventId: string | null;
  deviceId: number | null;
  petId: string | null;
  petName: string | null;
  duration: number | null;
  timestamp: number | null;
  content: LitterVisitContent | null;
  aesKey?: string | null;
  preview?: string | null;
  mediaApi?: string | null;
  enumEventType?: string | null;
  subContent?: PetKitLitterMediaSubContent[] | null;
}

export interface PetOutGraphEntry {
  eventId: string | null;
  petId: string | null;
  petName: string | null;
  duration: number | null;
  time: number | null;
  content: LitterVisitContent | null;
  aesKey?: string | null;
  preview?: string | null;
  mediaApi?: string | null;
  enumEventType?: string | null;
  subContent?: PetKitLitterMediaSubContent[] | null;
}

function normalizeVisitContent(
  content: LitterVisitRecordWire['content'],
): LitterVisitContent | null {
  if (!content) return null;
  return {
    timeIn: content.timeIn ?? null,
    timeOut: content.timeOut ?? null,
    petWeight: content.petWeight ?? null,
  };
}

export function normalizeLitterWorkState(
  workState: LitterWorkStateWire | null | undefined,
): LitterWorkState | null {
  if (!workState) return null;
  return {
    petInTime: workState.petInTime ?? null,
    workMode: workState.workMode ?? null,
    workProcess: workState.workProcess ?? null,
  };
}

export function normalizeLitterState(
  state: LitterDetailWire['state'],
): LitterState {
  return {
    petInTime: state?.petInTime ?? state?.workState?.petInTime ?? null,
    cameraStatus: state?.cameraStatus ?? null,
    battery: state?.battery ?? null,
    workState: normalizeLitterWorkState(state?.workState),
    pim: state?.pim ?? null,
    sandLack: state?.sandLack ?? null,
    boxFull: state?.boxFull ?? null,
    boxState: state?.boxState ?? null,
    deodorantLeftDays: state?.deodorantLeftDays ?? null,
    purificationLeftDays: state?.purificationLeftDays ?? null,
    errorCode: readErrorCode(state?.errorCode),
    wifiRssi: state?.wifi?.rsq ?? null,
  };
}

function normalizeLitterMediaFields(
  record: LitterVisitRecordWire | PetOutGraphEntryWire,
) {
  return {
    aesKey: record.aesKey ?? null,
    preview: record.preview ?? null,
    mediaApi: record.mediaApi ?? null,
    enumEventType: record.enumEventType ?? null,
    subContent: record.subContent ?? null,
  };
}

function normalizeLitterVisitRecord(
  record: LitterVisitRecordWire,
): LitterVisitRecord {
  return {
    eventId: record.eventId ?? null,
    deviceId: record.deviceId ?? null,
    petId: readCloudPetId(record.petId),
    petName: record.petName ?? null,
    duration: record.duration ?? null,
    timestamp: record.timestamp ?? null,
    content: normalizeVisitContent(record.content),
    ...normalizeLitterMediaFields(record),
  };
}

function normalizePetOutGraphEntry(
  entry: PetOutGraphEntryWire,
): PetOutGraphEntry {
  return {
    eventId: entry.eventId ?? null,
    petId: readCloudPetId(entry.petId),
    petName: entry.petName ?? null,
    duration: entry.duration ?? null,
    time: entry.time ?? null,
    content: normalizeVisitContent(entry.content),
    ...normalizeLitterMediaFields(entry),
  };
}

/**
 * The detail reply for the device `id`, or a `ResponseShapeError` naming
 * `request`.
 */
export function readLitterDetail(
  value: unknown,
  request: string,
  id: number,
): LitterDevice {
  const reply = requireShape(LitterDetailResponseCheck, value, request);
  return { id, state: normalizeLitterState(reply.state) };
}

/** A visit record list; a record that fails its check is handed to `skip`. */
export function readLitterVisitRecords(
  value: unknown,
  request: string,
  skip: SkipItem,
): LitterVisitRecord[] {
  const { items, path } = readRecordList(value, request);
  return keepValidItems(LitterVisitRecordCheck, items, path, skip).map(
    normalizeLitterVisitRecord,
  );
}

/** A pet-out graph; an entry that fails its check is handed to `skip`. */
export function readPetOutGraph(
  value: unknown,
  request: string,
  skip: SkipItem,
): PetOutGraphEntry[] {
  const { items, path } = readRecordList(value, request);
  return keepValidItems(PetOutGraphEntryCheck, items, path, skip).map(
    normalizePetOutGraphEntry,
  );
}
