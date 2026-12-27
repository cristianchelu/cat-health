import type {
  ActionDescriptor,
  ActionKey,
  KnownProcedureKey,
  PetFacetKey,
  ProcedureDescriptor,
  SettingDescriptor,
  SettingKey,
  WeightFacetDescriptor,
  WriteFailureReason,
} from 'shared';

/** How a write ended, once the device has had its say. */
export type Settlement =
  | { status: 'applied' }
  | { status: 'failed'; reason: WriteFailureReason; message?: string };

type Failure = Extract<Settlement, { status: 'failed' }>;

/**
 * What a channel reports once one write has left. `pending` carries whatever
 * the provider's confirmer needs to follow it up (a request id, a call key).
 */
export type Acceptance<R> =
  | { status: 'applied' }
  | { status: 'pending'; ref: R }
  | Failure;

/** A provider's transport: sends one encoded write. */
export interface WriteChannel<W, R = never> {
  submit(write: W): Promise<Acceptance<R>>;
}

/** Turns a pending acceptance into a settlement. */
export interface Confirmer<R> {
  settle(ref: R, signal: AbortSignal): Promise<Settlement>;
}

/**
 * One setting, owned by a provider: its descriptor, how to read it out of the
 * provider's state, and how to encode a new value into that provider's writes.
 * Pure over `S`, so a binding is tested without a device.
 */
export interface SettingBinding<W, S> {
  key: SettingKey;
  /** May depend on state: what a setting offers can change with what the device knows. */
  descriptor(state: S): SettingDescriptor;
  read(state: S): unknown;
  /**
   * Why a value that fits the descriptor still cannot be written: a rule of
   * this provider's that no value type states. Null when it can.
   */
  validate?(value: unknown, state: S): string | null;
  /**
   * The writes, in the order they must land. A write after one the device
   * has not confirmed yet waits for that confirmation, so a local record is
   * never ahead of the device it describes. May look things up first, and
   * throws `InvalidControlValueError` for a value a lookup rules out.
   */
  encode(value: unknown, state: S): W[] | Promise<W[]>;
}

/** One action, owned by a provider. Its descriptor may depend on state. */
export interface ActionBinding<W, S> {
  key: ActionKey;
  descriptor(state: S): ActionDescriptor;
  encode(args: Record<string, unknown>, state: S): W[];
}

/**
 * One known procedure, owned by a provider. Each step encodes to the writes
 * that carry it out; the step answers once they have all landed.
 */
export interface ProcedureBinding<W, S> {
  key: KnownProcedureKey;
  descriptor(state: S): ProcedureDescriptor;
  encode(step: string, inputs: Record<string, unknown>, state: S): W[];
}

/** What each facet's value is, and how a device describes holding it. */
export interface FacetTypes {
  /** Grams. */
  weight: { value: number; descriptor: WeightFacetDescriptor };
}

export type FacetValue<K extends PetFacetKey> = FacetTypes[K]['value'];

/** A pet as a device knows it: the id it takes in writes, and its own name for it. */
export interface RemotePet {
  id: string;
  name: string;
}

/** One facet of a roster as the device stands, keyed by the device's own pet ids. */
export interface FacetView<K extends PetFacetKey> {
  descriptor: FacetTypes[K]['descriptor'];
  /** What the device holds for each remote pet, null for none. */
  observed: ReadonlyMap<string, FacetValue<K> | null>;
}

export interface RosterView {
  remotePets: RemotePet[];
  facets: { [K in PetFacetKey]?: FacetView<K> };
}

/** A write of one facet for one remote pet; null clears it. */
export type FacetCommand = {
  [K in PetFacetKey]: {
    kind: 'facet';
    facet: K;
    externalPetId: string;
    value: FacetValue<K> | null;
  };
}[PetFacetKey];

/** A provider's pet roster: the pets a device knows, and the facets it holds for them. */
export interface RosterBinding<W> {
  /**
   * The roster as it stands. A provider whose device does not report it on
   * its own asks for it here; null when the device gives no usable answer.
   */
  read(): Promise<RosterView | null>;
  encode(command: FacetCommand): W[];
}

export interface ControlManifest {
  settings: SettingDescriptor[];
  actions: ActionDescriptor[];
  procedures: ProcedureDescriptor[];
}

/** One write, already validated against the manifest. */
export type ControlCommand =
  | { kind: 'setting'; key: SettingKey; value: unknown }
  | { kind: 'action'; key: ActionKey; args: Record<string, unknown> }
  | {
      kind: 'procedure';
      key: KnownProcedureKey;
      step: string;
      inputs: Record<string, unknown>;
    }
  | FacetCommand;

/** A submitted command, before the device has necessarily confirmed it. */
export type Submission =
  | { status: 'applied' }
  | Failure
  | { status: 'pending'; settle(signal: AbortSignal): Promise<Settlement> };

/**
 * What a controller offers `DeviceControl`. Built by `composeControlSurface`
 * from a provider's bindings, channel and confirmer; nothing above it sees
 * the provider's write or state types.
 */
export interface ControlSurface {
  manifest(): ControlManifest;
  readSettings(): ReadonlyMap<SettingKey, unknown>;
  /** A provider rule the command breaks, or null. See SettingBinding.validate. */
  validate(command: ControlCommand): string | null;
  submit(command: ControlCommand): Promise<Submission>;
  /** Reads the device's pet roster, as `RosterBinding.read` does. Absent when it keeps none. */
  roster?(): Promise<RosterView | null>;
}
