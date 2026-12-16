/**
 * Serves the PetLibro replay cloud on localhost, for a dev API started with
 * `PETLIBRO_API_BASE_URL` pointing here. Usage and scenarios are in
 * `src/services/devices/providers/petlibro/README.md`.
 *
 *   npm run fake-cloud:petlibro -w api -- [--port=8125] [--dispense-every=5]
 *     [--offline=<sn>] [--reshape] [--refuse-login]
 */
import { parseArgs } from 'node:util';

import { createPetLibroReplayCloud } from '../../services/devices/providers/petlibro/test/replayCloud.ts';
import { serveReplayCloud } from '../../services/devices/providers/petlibro/test/replayServer.ts';

const DEFAULT_PORT = 8125;

const { values } = parseArgs({
  options: {
    port: { type: 'string', default: String(DEFAULT_PORT) },
    'dispense-every': { type: 'string' },
    offline: { type: 'string' },
    reshape: { type: 'boolean', default: false },
    'refuse-login': { type: 'boolean', default: false },
  },
});

const cloud = createPetLibroReplayCloud();
const server = await serveReplayCloud(cloud, {
  port: Number(values.port),
  log: (line) => console.log(`[petlibro-replay] ${line}`),
});

const startup: Array<[string, Record<string, string>]> = [];
if (values['dispense-every']) {
  startup.push(['dispense-every', { minutes: values['dispense-every'] }]);
}
if (values.offline) startup.push(['offline', { sn: values.offline }]);
if (values.reshape) startup.push(['reshape', {}]);
if (values['refuse-login']) startup.push(['refuse-login', {}]);
for (const [action, params] of startup) {
  console.log(
    `[petlibro-replay] ${server.control(action, new URLSearchParams(params))}`,
  );
}

console.log(`[petlibro-replay] PetLibro replay cloud on ${server.url}`);
console.log(`[petlibro-replay] devices: ${cloud.serials.join(', ')}`);
console.log(
  `[petlibro-replay] switch scenarios with: curl -X POST '${server.url}/__replay/dispense'`,
);

const shutdown = () => {
  void server.close().then(() => process.exit(0));
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
