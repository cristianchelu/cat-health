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
import { readCloudPetId, readRecordList } from '../utils/apiPayload.ts';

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
}

export interface LitterDevice {
  id: number;
  name: string | null;
  sn: string;
  hardware: number;
  firmware: string;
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
  };
}

function normalizeLitter(response: LitterDetailWire): LitterDevice {
  return {
    id: response.id,
    name: response.name ?? null,
    sn: response.sn,
    hardware: response.hardware,
    firmware: String(response.firmware ?? ''),
    state: normalizeLitterState(response.state),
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

/** A litter box's detail reply, or a `ResponseShapeError` naming `request`. */
export function readLitterDetail(
  value: unknown,
  request: string,
): LitterDevice {
  return normalizeLitter(
    requireShape(LitterDetailResponseCheck, value, request),
  );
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
