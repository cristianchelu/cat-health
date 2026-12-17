/**
 * Serves every vendor's mock cloud on one port, each under its own path, with
 * one control panel at the root. Point a dev API at them with the variables
 * the startup prints, such as `PETKIT_API_BASE_URL=http://127.0.0.1:8120/petkit`.
 *
 *   npm run mock-clouds -w api -- [--port=8120] [--petkit-feed-every=5]
 *     [--petlibro-dispense-every=5] [--<vendor>-refuse-login] …
 */
import { runMockCloudServers } from '../../../test/helpers/mockCloud/mockCloudServer.ts';
import { petKitMock } from './petkit.ts';
import { petLibroMock } from './petlibro.ts';

await runMockCloudServers({
  defaultPort: 8120,
  vendors: [petKitMock, petLibroMock],
});
