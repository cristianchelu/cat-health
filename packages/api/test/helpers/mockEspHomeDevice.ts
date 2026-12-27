import assert from 'node:assert/strict';
import { createServer, type Server, type Socket } from 'node:net';
import {
  createESPHomeHandshake,
  decodeProtobuf,
  ENTITY_SCHEMAS,
  encodeProtoFields,
  encodeVarint,
  extractFixed32Field,
  extractNumberField,
  MessageType,
  readVarint,
  WireType,
  type CipherState,
  type EntitySchema,
  type FieldSpec,
  type ProtoField,
  type RepeatedFieldSpec,
  type ServiceArgType,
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

export type MockEntityType =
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
export type MockEntityField = string | number | boolean | readonly string[];

export interface MockEntity {
  type: MockEntityType;
  key: number;
  name: string;
  /** Left out, the wire carries none, as ESPHome ≥2025.10 does when the name derives it. */
  objectId?: string;
  fields?: Record<string, MockEntityField>;
}

/** A user-defined action, which takes any arguments. */
export interface MockService {
  key: number;
  name: string;
  args: readonly { name: string; type: ServiceArgType }[];
  /** ESPHome's `SupportsResponseType`; left out, the action answers nothing. */
  supportsResponse?: number;
}

/** A client's call to one of the device's actions. */
export interface MockServiceCall {
  name: string;
  /** 0 when the client wants no answer. */
  callId: number;
}

export interface MockServiceAnswer {
  success: boolean;
  errorMessage?: string;
  /** Sent as it is, so a test can send what is not JSON. */
  data?: string;
}

/** `null` is a publish with `missing_state` set: ESPHome's "unknown". */
export type MockState = string | number | boolean | null;

export interface MockDeviceOptions {
  /** Answer the handshake with this API major version. */
  helloMajor?: number;
  /** Speak Noise with this base64 key, as a device with `api: encryption:` does. */
  encryptionKey?: string;
  entities?: readonly MockEntity[];
  /** The state dump the device sends when a client subscribes. */
  states?: ReadonlyMap<number, MockState>;
  services?: readonly MockService[];
  /** Runs whenever a client calls any of `services`. */
  onServiceCall?: (device: MockEspHomeDevice, call: MockServiceCall) => void;
}

interface Frame {
  type: number;
  payload: Buffer;
  consumed: number;
}

interface NoiseFrame {
  body: Buffer;
  consumed: number;
}

type NoiseSession =
  | { phase: 'hello' | 'handshake' }
  | { phase: 'data'; send: CipherState; receive: CipherState };

const NO_AD = Buffer.alloc(0);

/**
 * An ESPHome device on a loopback port, plaintext unless given a key. It lists the entities it was
 * given, dumps their states on subscribe, publishes more on demand, and
 * answers pings. Its sockets can be dropped at will, which is what a rebooting
 * device looks like from the client's side.
 */
export class MockEspHomeDevice {
  readonly sockets = new Set<Socket>();
  connections = 0;
  private server: Server | null = null;
  private readonly options: MockDeviceOptions;
  private readonly pongWaiters = new Map<Socket, Array<() => void>>();
  /** Sessions that have subscribed to states, the only ones a device publishes to. */
  private readonly subscribed = new Set<Socket>();
  private readonly subscribeWaiters: Array<() => void> = [];
  private readonly noise = new Map<Socket, NoiseSession>();

  private constructor(options: MockDeviceOptions) {
    this.options = options;
  }

  static async listen(
    options: MockDeviceOptions = {},
    port = 0,
    host = '127.0.0.1',
  ): Promise<MockEspHomeDevice> {
    const device = new MockEspHomeDevice(options);
    await device.start(port, host);
    return device;
  }

  get host(): string {
    return this.address().address;
  }

  get port(): number {
    return this.address().port;
  }

  private address() {
    const address = this.server?.address();
    if (
      address === null ||
      address === undefined ||
      typeof address === 'string'
    ) {
      throw new Error('mock device is not listening');
    }
    return address;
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
  async publish(key: number, state: MockState): Promise<void> {
    for (const socket of this.subscribed) {
      this.sendState(socket, key, state);
    }
    await this.roundTrip();
  }

  /** Answer an action call, on every live session. */
  answer(
    callId: number,
    { success, errorMessage = '', data = '' }: MockServiceAnswer,
  ): void {
    for (const socket of this.sockets) {
      this.send(
        socket,
        MessageType.EXECUTE_SERVICE_RESPONSE,
        encodeProtoFields([
          { fieldNumber: 1, value: callId, wireType: WireType.VARINT },
          ...(success
            ? [{ fieldNumber: 2, value: 1, wireType: WireType.VARINT }]
            : []),
          ...encodeString(3, errorMessage),
          ...encodeString(4, data),
        ]),
      );
    }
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

  private start(port: number, host: string): Promise<void> {
    // Without noDelay, a frame written while the last is unacknowledged waits
    // out the client's delayed ACK, about 40 ms per exchange on loopback.
    const server = createServer({ noDelay: true }, (socket) =>
      this.serve(socket),
    );
    this.server = server;
    return new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, host, () => resolve());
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

    const key = this.options.encryptionKey;
    if (key !== undefined) {
      this.noise.set(socket, { phase: 'hello' });
    }
    let pending = Buffer.alloc(0);
    socket.on('data', (chunk: Buffer) => {
      pending = Buffer.concat([pending, chunk]);
      for (;;) {
        if (key === undefined) {
          const frame = readFrame(pending);
          if (frame === null) return;
          pending = pending.subarray(frame.consumed);
          this.handle(socket, frame.type, frame.payload);
          continue;
        }
        if (pending.length > 0 && pending[0] !== 0x01) {
          socket.destroy();
          return;
        }
        const frame = readNoiseFrame(pending);
        if (frame === null) return;
        pending = pending.subarray(frame.consumed);
        this.handleNoise(socket, frame.body, key);
      }
    });
  }

  /** The responder side of ESPHome's Noise NNpsk0 handshake, then decryption. */
  private handleNoise(socket: Socket, body: Buffer, key: string): void {
    const session = this.noise.get(socket);
    if (session === undefined) return;
    switch (session.phase) {
      case 'hello':
        this.noise.set(socket, { phase: 'handshake' });
        this.writeNoise(
          socket,
          Buffer.concat([Buffer.from([0x01]), Buffer.from('mock\0')]),
        );
        return;
      case 'handshake': {
        const responder = createESPHomeHandshake({
          role: 'responder',
          psk: Buffer.from(key, 'base64'),
        });
        try {
          responder.readMessage(body.subarray(1));
        } catch {
          this.writeNoise(
            socket,
            Buffer.concat([
              Buffer.from([0x01]),
              Buffer.from('Handshake MAC failure'),
            ]),
          );
          socket.end();
          return;
        }
        const reply = responder.writeMessage();
        const { sendCipher, receiveCipher } = responder;
        assert.ok(sendCipher && receiveCipher, 'handshake left no ciphers');
        this.writeNoise(socket, Buffer.concat([Buffer.from([0x00]), reply]));
        this.noise.set(socket, {
          phase: 'data',
          send: sendCipher,
          receive: receiveCipher,
        });
        return;
      }
      case 'data': {
        const inner = session.receive.DecryptWithAd(NO_AD, body);
        this.handle(socket, inner.readUInt16BE(0), inner.subarray(4));
        return;
      }
    }
  }

  private writeNoise(socket: Socket, body: Buffer): void {
    if (socket.destroyed) return;
    const header = Buffer.from([0x01, 0, 0]);
    header.writeUInt16BE(body.length, 1);
    socket.write(Buffer.concat([header, body]));
  }

  private forget(socket: Socket): void {
    this.sockets.delete(socket);
    this.subscribed.delete(socket);
    this.noise.delete(socket);
    for (const resolve of this.pongWaiters.get(socket) ?? []) resolve();
    this.pongWaiters.delete(socket);
  }

  private send(
    socket: Socket,
    type: number,
    payload: Buffer = Buffer.alloc(0),
  ): void {
    if (socket.destroyed) return;
    const session = this.noise.get(socket);
    if (session?.phase === 'data') {
      const inner = Buffer.alloc(4 + payload.length);
      inner.writeUInt16BE(type, 0);
      inner.writeUInt16BE(payload.length, 2);
      payload.copy(inner, 4);
      this.writeNoise(socket, session.send.EncryptWithAd(NO_AD, inner));
      return;
    }
    socket.write(
      Buffer.concat([
        Buffer.from([0x00]),
        encodeVarint(payload.length),
        encodeVarint(type),
        payload,
      ]),
    );
  }

  private sendState(socket: Socket, key: number, state: MockState): void {
    const entity = this.options.entities?.find((entry) => entry.key === key);
    assert.ok(entity, `mock device lists no entity with key ${key}`);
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
    for (const service of this.options.services ?? []) {
      this.send(
        socket,
        MessageType.LIST_ENTITIES_SERVICES_RESPONSE,
        encodeProtoFields([
          ...encodeString(1, service.name),
          { fieldNumber: 2, value: service.key, wireType: WireType.FIXED32 },
          ...service.args.map((arg) => ({
            fieldNumber: 3,
            value: encodeProtoFields([
              ...encodeString(1, arg.name),
              { fieldNumber: 2, value: arg.type, wireType: WireType.VARINT },
            ]),
            wireType: WireType.LENGTH_DELIMITED,
          })),
          ...(service.supportsResponse
            ? [
                {
                  fieldNumber: 4,
                  value: service.supportsResponse,
                  wireType: WireType.VARINT,
                },
              ]
            : []),
        ]),
      );
    }
    this.send(socket, MessageType.LIST_ENTITIES_DONE_RESPONSE);
  }

  private serviceCalled(payload: Buffer): void {
    const fields = decodeProtobuf(payload, { maxFieldsPerMessage: 64 });
    const key = extractFixed32Field(fields, 1);
    const service = this.options.services?.find((entry) => entry.key === key);
    assert.ok(service, `mock device lists no action with key ${key}`);
    this.options.onServiceCall?.(this, {
      name: service.name,
      callId: extractNumberField(fields, 3) ?? 0,
    });
  }

  private handle(socket: Socket, type: number, payload: Buffer): void {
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
            ...encodeString(3, 'mock 2025.10.0'),
            ...encodeString(4, 'mock'),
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
            ...encodeString(2, 'mock'),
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
      case MessageType.EXECUTE_SERVICE_REQUEST:
        this.serviceCalled(payload);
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
  assert.equal(buffer[0], 0x00, 'client must speak plaintext to the mock');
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

function readNoiseFrame(buffer: Buffer): NoiseFrame | null {
  if (buffer.length < 3) return null;
  const consumed = 3 + buffer.readUInt16BE(1);
  return buffer.length < consumed
    ? null
    : { body: buffer.subarray(3, consumed), consumed };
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
  value: MockEntityField,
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
    `mock device cannot encode a ${valueType} number`,
  );
  assert.ok(value >= 0, 'mock device encodes non-negative varints only');
  return value === 0 ? [] : [{ fieldNumber, value, wireType: WireType.VARINT }];
}

export interface MockDeviceBench {
  device: MockEspHomeDevice;
  /** The device's row, its config pointing at the mock. */
  row: Device;
  deps: AccountDeps;
  /** Connects, and resolves once the controller has handled the entity list and the state dump. */
  connect(controller: DeviceController): Promise<void>;
  /** Disconnects every controller `connect` was given, then stops the mock. */
  close(): Promise<void>;
}

export type MockDeviceBenchOptions = MockDeviceOptions & {
  type: DeviceType;
  config?: Record<string, unknown>;
  /**
   * Listen on this port, at a loopback address of the mock's own so parallel
   * runs cannot collide, and leave the port out of the device config.
   */
  listenPort?: number;
};

/** A mock device on loopback with a device row in `ctx.db` addressing it. */
export async function benchMockEspHomeDevice(
  ctx: TestDbContext,
  { type, config = {}, listenPort, ...options }: MockDeviceBenchOptions,
): Promise<MockDeviceBench> {
  const device =
    listenPort === undefined
      ? await MockEspHomeDevice.listen(options)
      : await listenOnOwnLoopbackAddress(options, listenPort);
  const address =
    listenPort === undefined
      ? { host: device.host, port: device.port }
      : { host: device.host };
  const account = await insertProviderAccount(ctx.db, { provider: 'esphome' });
  const row = await insertDevice(ctx.db, {
    provider_account_id: account.id,
    external_id: `mock-${device.host}-${device.port}`,
    name: 'Mock',
    type,
    config: { ...address, ...config },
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

/** Linux routes all of 127.0.0.0/8 to loopback, so an address of its own frees a fixed port. */
async function listenOnOwnLoopbackAddress(
  options: MockDeviceOptions,
  port: number,
): Promise<MockEspHomeDevice> {
  const octet = () => 1 + Math.floor(Math.random() * 254);
  for (let attempt = 0; attempt < 20; attempt++) {
    const host = `127.${octet()}.${octet()}.${octet()}`;
    try {
      return await MockEspHomeDevice.listen(options, port, host);
    } catch (error) {
      const inUse =
        error instanceof Error &&
        'code' in error &&
        error.code === 'EADDRINUSE';
      if (!inUse) throw error;
    }
  }
  throw new Error(`no free loopback address for port ${port}`);
}
