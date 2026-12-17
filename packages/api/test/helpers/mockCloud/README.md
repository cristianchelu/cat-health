# Mock clouds

A vendor's cloud, mocked once and used two ways: by tests through `fetch`, and
by a dev API through a local HTTP server. PetLibro's
(`providers/petlibro/test/mockCloud.ts`) and PetKit's
(`providers/petkit/test/mockCloud.ts`) are built on this.

What this folder owns:

- `mockCloud.ts`: routing a request (method, path or pattern) to an answer,
  over `fetch` or HTTP alike; recording requests for tests; parsing JSON or
  form bodies; loading capture files.
- `replayState.ts`: moving captured times to now; per-device live state a
  scenario changes.
- `mockCloudServer.ts`: the HTTP server (`POST /__mock/<scenario>`,
  `GET /` for state), timers a scenario starts, and the dev server's startup
  with `--port` and the vendor's flags.
- `panel.html`: the control panel the server shows a browser at `GET /`. It
  draws every control a vendor declares and a card per device (on the account
  or removed, online, events, sensor presets and every field), from
  `GET /__panel/model`.

What a vendor's mock supplies:

- its controls, each with the label the panel shows, the parameter naming its
  device, and whether it is a switch;
- its panel: the devices with their fields and presets, and which controls
  set fields, put a device on the account and bring it online;
- its routes, answering in the vendor's envelope;
- its auth: which header carries a session, what a refused or expired one
  answers;
- its literals: paths, error codes, ids. Never the provider's constants, so a
  change to the provider cannot quietly change what the mock answers;
- its captures, with a README saying where each came from;
- its scenarios, as named controls;
- a `src/scripts/mock-clouds/<vendor>.ts` exporting its `MockCloudVendor`,
  listed in `src/scripts/mock-clouds/index.ts`, and a base-URL seam in the
  provider.

`npm run mock-clouds -w api` serves every vendor on one port (8120), each under
`/<slug>`, with the panel at the root. A vendor's start flags take its slug:
`--petkit-feed-every=5`.

Running them against a dev API or a throwaway demo is in
[`docs/mock-clouds.md`](../../../../../docs/mock-clouds.md).
