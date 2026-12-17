import net from 'node:net';
import tls from 'node:tls';
import mqttPacket, {
  type IConnectPacket,
  type ISubscribePacket,
} from 'mqtt-packet';

export interface MockBrokerOptions {
  /** Returns the CONNACK return code for a CONNECT; 0 accepts. */
  answer: (packet: IConnectPacket) => number;
  /** Whether a QoS 1 PUBLISH gets its PUBACK; defaults to true. */
  acknowledge?: boolean;
  /** Serve MQTT over TLS with this key and certificate instead of plain TCP. */
  tls?: { key: string; cert: string };
}

export interface ReceivedPublish {
  topic: string;
  payload: Buffer;
  retain: boolean;
  qos: number;
}

export interface MockBroker {
  url: string;
  port: number;
  /** Every CONNECT, will included. */
  connects: IConnectPacket[];
  /** Every PUBLISH a client sent, in arrival order. */
  received: ReceivedPublish[];
  /** Topic filters from every SUBSCRIBE, in arrival order. */
  subscriptions: string[];
  /** Deliver a message to every connected client, subscribed or not. */
  publish(topic: string, payload: string | Buffer, retain?: boolean): void;
  close(): Promise<void>;
}

/**
 * Just enough MQTT 3.1.1 to accept or refuse a CONNECT, acknowledge a
 * SUBSCRIBE, push a PUBLISH and record the ones clients send. It does no topic
 * matching, routing or will delivery: the client under test hears only what
 * `publish` sends.
 */
export async function startMockBroker(
  options: MockBrokerOptions,
): Promise<MockBroker> {
  const connects: IConnectPacket[] = [];
  const subscriptions: string[] = [];
  const received: ReceivedPublish[] = [];
  const sockets = new Set<net.Socket>();

  const onConnection = (socket: net.Socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    const parser = mqttPacket.parser();
    parser.on('packet', (packet) => {
      if (packet.cmd === 'connect') {
        connects.push(packet);
        const returnCode = options.answer(packet);
        socket.write(
          mqttPacket.generate({
            cmd: 'connack',
            returnCode,
            sessionPresent: false,
          }),
        );
        if (returnCode !== 0) socket.end();
      } else if (packet.cmd === 'subscribe') {
        const subscribe = packet as ISubscribePacket;
        for (const sub of subscribe.subscriptions)
          subscriptions.push(sub.topic);
        socket.write(
          mqttPacket.generate({
            cmd: 'suback',
            messageId: subscribe.messageId,
            granted: subscribe.subscriptions.map((sub) => sub.qos),
          }),
        );
      } else if (packet.cmd === 'publish') {
        received.push({
          topic: packet.topic,
          payload: Buffer.from(packet.payload),
          retain: packet.retain,
          qos: packet.qos,
        });
        if (
          options.acknowledge !== false &&
          packet.qos === 1 &&
          packet.messageId !== undefined
        ) {
          socket.write(
            mqttPacket.generate({
              cmd: 'puback',
              messageId: packet.messageId,
            }),
          );
        }
      } else if (packet.cmd === 'pingreq') {
        socket.write(mqttPacket.generate({ cmd: 'pingresp' }));
      }
    });
    socket.on('data', (chunk) => parser.parse(chunk));
    socket.on('error', () => {});
  };
  const server = options.tls
    ? tls.createServer(options.tls, onConnection)
    : net.createServer(onConnection);
  // A client that refuses the certificate drops the handshake; that is the test's business.
  server.on('tlsClientError', () => {});

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address == null || typeof address === 'string') {
    throw new Error('the mock broker is not listening on a TCP port');
  }

  return {
    url: `${options.tls ? 'mqtts' : 'mqtt'}://127.0.0.1:${address.port}`,
    port: address.port,
    connects,
    received,
    subscriptions,
    publish: (topic, payload, retain = false) => {
      const packet = mqttPacket.generate({
        cmd: 'publish',
        topic,
        payload: typeof payload === 'string' ? Buffer.from(payload) : payload,
        qos: 0,
        retain,
        dup: false,
      });
      for (const socket of sockets) socket.write(packet);
    },
    close: () =>
      new Promise<void>((resolve) => {
        for (const socket of sockets) socket.destroy();
        server.close(() => resolve());
      }),
  };
}
