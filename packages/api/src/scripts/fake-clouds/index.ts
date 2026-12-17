/**
 * Serves every vendor's fake cloud on one port, each under its own path, with
 * one control panel at the root. Point a dev API at them with the variables
 * the startup prints, such as `PETKIT_API_BASE_URL=http://127.0.0.1:8120/petkit`.
 *
 *   npm run fake-clouds -w api -- [--port=8120] [--petkit-feed-every=5]
 *     [--petlibro-dispense-every=5] [--<vendor>-refuse-login] …
 */
import { runFakeCloudServers } from '../../../test/helpers/fakeCloud/fakeCloudServer.ts';
import { petKitFake } from './petkit.ts';
import { petLibroFake } from './petlibro.ts';

await runFakeCloudServers({
  defaultPort: 8120,
  vendors: [petKitFake, petLibroFake],
});
