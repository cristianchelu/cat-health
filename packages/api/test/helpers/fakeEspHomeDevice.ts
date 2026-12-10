import assert from 'node:assert/strict';
import { createServer, type Server, type Socket } from 'node:net';
import {
  ENTITY_SCHEMAS,
  encodeProtoFields,
  encodeVarint,
  MessageType,
  readVarint,
  WireType,
  type EntitySchema,
  type FieldSpec,
  type ProtoField,
  type RepeatedFieldSpec,
} from 'esphome-client';
import type { DeviceType } from 'shared';

import type { Device } from '../../src/database/types/DeviceTable.ts';
import type {
  AccountDeps,
  DeviceController,
} from '../../src/services/devices/types.ts';
import { testAccountDeps } from './accountDeps.ts';
import { insertDevice, insertProviderAccount } from './fixtures.ts';
import type { TestDbContext } from './testDb.ts';

export type FakeEntityType =
  | 'sensor'
  | 'binary_sensor'
  | 'number'
  | 'switch'
  | 'select'
  | 'text_sensor'
  | 'text'
  | 'button'
  | 'camera';

/** A scalar or repeated ListEntities field, named as `ENTITY_SCHEMAS` names it. */
export type FakeEntityField = string | number | boolean | readonly string[];

export interface FakeEntity {
  type: FakeEntityType;
  key: number;
  name: string;
  /** Left out, the wire carries none, as ESPHome ≥2025.10 does when the name derives it. */
  objectId?: string;
  fields?: Record<string, FakeEntityField>;
}

/** `null` is a publish with `missing_state` set: ESPHome's "unknown". */
export type FakeState = string | number | boolean | null;

export interface FakeDeviceOptions {
  /** Answer the handshake with this API major version. */
  helloMajor?: number;
  entities?: readonly FakeEntity[];
  /** The state dump the device sends when a client subscribes. */
  states?: ReadonlyMap<number, FakeState>;
}

interface Frame {
  type: number;
  payload: Buffer;
  consumed: number;
}

/**
 * A plaintext ESPHome device on a loopback port. It lists the entities it was
 * given, dumps their states on subscribe, publishes more on demand, and
 * answers pings. Its sockets can be dropped at will, which is what a rebooting
 * device looks like from the client's side.
 */
export class FakeEspHomeDevice {
  readonly sockets = new Set<Socket>();
  connections = 0;
  private server: Server | null = null;
  private readonly options: FakeDeviceOptions;
  private readonly pongWaiters = new Map<Socket, Array<() => void>>();
  /** Sessions that have subscribed to states, the only ones a device publishes to. */
  private readonly subscribed = new Set<Socket>();
  private readonly subscribeWaiters: Array<() => void> = [];

  private constructor(options: FakeDeviceOptions) {
    this.options = options;
  }

  static async listen(
    options: FakeDeviceOptions = {},
    port = 0,
  ): Promise<FakeEspHomeDevice> {
    const device = new FakeEspHomeDevice(options);
    await device.start(port);
    return device;
  }

  get port(): number {
    const address = this.server?.address();
    if (
      address === null ||
      address === undefined ||
      typeof address === 'string'
    ) {
      throw new Error('fake device is not listening');
    }
    return address.port;
  }

  /**
   * Resolves once a session has subscribed and handled the state dump. The
   * client answers a device ping after every frame sent before it, so the
   * pong is the barrier.
   */
  async ready(): Promise<void> {
    while (this.subscribed.size === 0) {
      await new Promise<void>((resolve) => this.subscribeWaiters.push(resolve));
    }
    await this.roundTrip();
  }

  /** Publish a state to every subscribed session, resolving once handled. */
  async publish(key: number, state: FakeState): Promise<void> {
    for (const socket of this.subscribed) {
      this.sendState(socket, key, state);
    }
    await this.roundTrip();
  }

  /** Kill every live session without closing the listener. */
  dropAll(): void {
    for (const socket of this.sockets) {
      this.forget(socket);
      socket.destroy();
    }
  }

  async close(): Promise<void> {
    this.dropAll();
    const server = this.server;
    this.server = null;
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }

  private start(port: number): Promise<void> {
    const server = createServer((socket) => this.serve(socket));
    this.server = server;
    return new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, '127.0.0.1', () => resolve());
    });
  }

  private roundTrip(): Promise<void> {
    const pongs = [...this.subscribed].map(
      (socket) =>
        new Promise<void>((resolve) => {
          const waiters = this.pongWaiters.get(socket) ?? [];
          waiters.push(resolve);
          this.pongWaiters.set(socket, waiters);
          this.send(socket, MessageType.PING_REQUEST);
        }),
    );
    return Promise.all(pongs).then(() => {});
  }

  private serve(socket: Socket): void {
    this.connections++;
    this.sockets.add(socket);
    socket.on('close', () => this.forget(socket));
    socket.on('error', () => {});

    let pending = Buffer.alloc(0);
    socket.on('data', (chunk: Buffer) => {
      pending = Buffer.concat([pending, chunk]);
      for (;;) {
        const frame = readFrame(pending);
        if (frame === null) return;
        pending = pending.subarray(frame.consumed);
        this.handle(socket, frame.type);
      }
    });
  }

  private forget(socket: Socket): void {
    this.sockets.delete(socket);
    this.subscribed.delete(socket);
    for (const resolve of this.pongWaiters.get(socket) ?? []) resolve();
    this.pongWaiters.delete(socket);
  }

  private send(
    socket: Socket,
    type: number,
    payload: Buffer = Buffer.alloc(0),
  ): void {
    if (socket.destroyed) return;
    socket.write(
      Buffer.concat([
        Buffer.from([0x00]),
        encodeVarint(payload.length),
        encodeVarint(type),
        payload,
      ]),
    );
  }

  private sendState(socket: Socket, key: number, state: FakeState): void {
    const entity = this.options.entities?.find((entry) => entry.key === key);
    assert.ok(entity, `fake device lists no entity with key ${key}`);
    const schema: EntitySchema = ENTITY_SCHEMAS[entity.type];
    const fields: ProtoField[] = [
      {
        fieldNumber: schema.state.keyFieldNumber,
        value: key,
        wireType: WireType.FIXED32,
      },
    ];
    const stateSpec = schema.state.fields.state;
    assert.ok(stateSpec, `${entity.type} has no state field`);
    if (state === null) {
      const missing = schema.state.fields.missingState;
      assert.ok(missing, `${entity.type} cannot report a missing state`);
      fields.push(...encodeField(missing, true));
    } else {
      fields.push(...encodeField(stateSpec, state));
    }
    this.send(socket, schema.state.messageType, encodeProtoFields(fields));
  }

  private listEntities(socket: Socket): void {
    for (const entity of this.options.entities ?? []) {
      const schema: EntitySchema = ENTITY_SCHEMAS[entity.type];
      const list = schema.listEntities;
      const fields: ProtoField[] = [
        ...encodeString(list.objectIdFieldNumber, entity.objectId ?? ''),
        {
          fieldNumber: list.keyFieldNumber,
          value: entity.key,
          wireType: WireType.FIXED32,
        },
        ...encodeString(list.nameFieldNumber, entity.name),
      ];
      for (const [name, value] of Object.entries(entity.fields ?? {})) {
        const spec = list.fields[name] ?? list.repeatedFields?.[name];
        assert.ok(spec, `${entity.type} lists no field named ${name}`);
        fields.push(...encodeField(spec, value));
      }
      this.send(socket, list.messageType, encodeProtoFields(fields));
    }
    this.send(socket, MessageType.LIST_ENTITIES_DONE_RESPONSE);
  }

  private handle(socket: Socket, type: number): void {
    switch (type) {
      case MessageType.HELLO_REQUEST:
        this.send(
          socket,
          MessageType.HELLO_RESPONSE,
          encodeProtoFields([
            {
              fieldNumber: 1,
              value: this.options.helloMajor ?? 1,
              wireType: WireType.VARINT,
            },
            { fieldNumber: 2, value: 14, wireType: WireType.VARINT },
            ...encodeString(3, 'fake 2025.10.0'),
            ...encodeString(4, 'fake'),
          ]),
        );
        break;
      case MessageType.CONNECT_REQUEST:
        this.send(socket, MessageType.CONNECT_RESPONSE);
        break;
      case MessageType.DEVICE_INFO_REQUEST:
        this.send(
          socket,
          MessageType.DEVICE_INFO_RESPONSE,
          encodeProtoFields([
            ...encodeString(2, 'fake'),
            ...encodeString(3, 'AA:BB:CC:DD:EE:FF'),
            ...encodeString(4, '2025.10.0'),
          ]),
        );
        break;
      case MessageType.LIST_ENTITIES_REQUEST:
        this.listEntities(socket);
        break;
      case MessageType.SUBSCRIBE_STATES_REQUEST:
        for (const [key, state] of this.options.states ?? []) {
          this.sendState(socket, key, state);
        }
        this.subscribed.add(socket);
        for (const resolve of this.subscribeWaiters.splice(0)) resolve();
        break;
      case MessageType.PING_REQUEST:
        this.send(socket, MessageType.PING_RESPONSE);
        break;
      case MessageType.PING_RESPONSE:
        this.pongWaiters.get(socket)?.shift()?.();
        break;
      case MessageType.DISCONNECT_REQUEST:
        this.send(socket, MessageType.DISCONNECT_RESPONSE);
        socket.end();
        break;
      default:
        break;
    }
  }
}

function readFrame(buffer: Buffer): Frame | null {
  if (buffer.length < 3) return null;
  assert.equal(buffer[0], 0x00, 'client must speak plaintext to the fake');
  try {
    const [length, lengthBytes] = readVarint(buffer, 1);
    const [type, typeBytes] = readVarint(buffer, 1 + lengthBytes);
    const start = 1 + lengthBytes + typeBytes;
    const consumed = start + length;
    return buffer.length < consumed
      ? null
      : { type, payload: buffer.subarray(start, consumed), consumed };
  } catch {
    return null;
  }
}

function encodeString(fieldNumber: number, value: string): ProtoField[] {
  return value === ''
    ? []
    : [
        {
          fieldNumber,
          value: Buffer.from(value, 'utf8'),
          wireType: WireType.LENGTH_DELIMITED,
        },
      ];
}

/**
 * One field as a device writes it: proto3 leaves out a zero, `false` or empty
 * string, so the client sees those as absent, exactly as on real hardware.
 */
function encodeField(
  spec: FieldSpec | RepeatedFieldSpec,
  value: FakeEntityField,
): ProtoField[] {
  const { fieldNumber, valueType } = spec;
  if (typeof value === 'object') {
    return value.flatMap((entry) => encodeString(fieldNumber, entry));
  }
  if (typeof value === 'string') {
    return encodeString(fieldNumber, value);
  }
  if (typeof value === 'boolean') {
    return value ? [{ fieldNumber, value: 1, wireType: WireType.VARINT }] : [];
  }
  if (valueType === 'float') {
    if (value === 0) return [];
    const bytes = Buffer.alloc(4);
    bytes.writeFloatLE(value, 0);
    return [{ fieldNumber, value: bytes, wireType: WireType.FIXED32 }];
  }
  if (valueType === 'fixed32') {
    return value === 0
      ? []
      : [{ fieldNumber, value, wireType: WireType.FIXED32 }];
  }
  assert.ok(
    valueType === 'varint' || valueType === 'enum',
    `fake device cannot encode a ${valueType} number`,
  );
  assert.ok(value >= 0, 'fake device encodes non-negative varints only');
  return value === 0 ? [] : [{ fieldNumber, value, wireType: WireType.VARINT }];
}

export interface FakeDeviceBench {
  device: FakeEspHomeDevice;
  /** The device's row, its config pointing at the fake. */
  row: Device;
  deps: AccountDeps;
  /** Connects, and resolves once the controller has handled the entity list and the state dump. */
  connect(controller: DeviceController): Promise<void>;
  /** Disconnects every controller `connect` was given, then stops the fake. */
  close(): Promise<void>;
}

export type FakeDeviceBenchOptions = FakeDeviceOptions & {
  type: DeviceType;
  config?: Record<string, unknown>;
};

/** A fake device on loopback with a device row in `ctx.db` addressing it. */
export async function benchFakeEspHomeDevice(
  ctx: TestDbContext,
  { type, config = {}, ...options }: FakeDeviceBenchOptions,
): Promise<FakeDeviceBench> {
  const device = await FakeEspHomeDevice.listen(options);
  const account = await insertProviderAccount(ctx.db, { provider: 'esphome' });
  const row = await insertDevice(ctx.db, {
    provider_account_id: account.id,
    external_id: `fake-${device.port}`,
    name: 'Fake',
    type,
    config: { host: '127.0.0.1', port: device.port, ...config },
  });
  const controllers: DeviceController[] = [];
  return {
    device,
    row,
    deps: testAccountDeps(ctx),
    async connect(controller) {
      controllers.push(controller);
      await controller.connect();
      await device.ready();
    },
    async close() {
      for (const controller of controllers) {
        await controller.disconnect();
      }
      await device.close();
    },
  };
}
