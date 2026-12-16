# Fake clouds

A vendor's cloud, faked once and used two ways: by tests through `fetch`, and
by a dev API through a local HTTP server. PetLibro's
(`providers/petlibro/test/replayCloud.ts`) and PetKit's
(`providers/petkit/test/fakeCloud.ts`) are built on this.

What this folder owns:

- `fakeCloud.ts`: routing a request (method, path or pattern) to an answer,
  over `fetch` or HTTP alike; recording requests for tests; parsing JSON or
  form bodies; loading capture files.
- `replayState.ts`: moving captured times to now; per-device live state a
  scenario changes.
- `fakeCloudServer.ts`: the HTTP server (`POST /__replay/<scenario>`,
  `GET /` for state), timers a scenario starts, and the dev server's startup
  with `--port` and the vendor's flags.

What a vendor's fake supplies:

- its routes, answering in the vendor's envelope;
- its auth: which header carries a session, what a refused or expired one
  answers;
- its literals: paths, error codes, ids. Never the provider's constants, so a
  change to the provider cannot quietly change what the fake answers;
- its captures, with a README saying where each came from;
- its scenarios, as named controls;
- a `src/scripts/fake-clouds/<vendor>.ts` that calls `runFakeCloudServer`, a
  `fake-cloud:<vendor>` npm script, and a base-URL seam in the provider.
