# PetLibro provider

Polls PetLibro's cloud (the endpoints the community Home Assistant integration
uses) for device presence and feeder dispenses.

## Developing without a PetLibro device

The mock cloud answers PetLibro's endpoints from the community captures in
[`captures/`](captures/README.md): a One RFID feeder, a Granary 2 Vision, a
Dockstream fountain and a Luma litter box.

1. Start the mock clouds (port 8120), dispensing on every feeder every 5
   minutes:

   ```bash
   npm run mock-clouds -w api -- --petlibro-dispense-every=5
   ```

   It is also the `mock-clouds` entry in `.claude/launch.json`.

2. Point the dev API at it, in `packages/api/.env`, and restart the API:

   ```bash
   PETLIBRO_API_BASE_URL=http://127.0.0.1:8120/petlibro
   ```

   The API logs a warning for each PetLibro account while this is set.

3. In the UI, add a PetLibro account with any email and password, register
   the devices discovery offers, and give the feeders a food. Dispenses show up
   as food served at the next poll (every 5 minutes, or at once after an API
   restart).

### Scenarios

Open http://127.0.0.1:8120 in a browser for the control panel: every scenario
below, plus taking devices off the account and setting their sensors. The same
switches answer a POST to `http://127.0.0.1:8120/petlibro`; `GET /` without a
browser shows the state.

| Request                                         | What happens                                                           |
| ----------------------------------------------- | ---------------------------------------------------------------------- |
| `/__mock/dispense?sn=…&portions=2`              | files one dispense now (every feeder without `sn`)                     |
| `/__mock/dispense-every?minutes=2`              | files one every 2 minutes; `minutes=0` stops                           |
| `/__mock/offline?sn=…&minutes=10`               | the device reports offline, back after 10 minutes (or `online?sn=…`)   |
| `/__mock/real-info?sn=…&surplusGrain=false`     | sets fields of one device's `realInfo`, as a changed sensor would      |
| `/__mock/account?sn=…&on=false`                 | takes a device off the account (`on=true` puts it back)                |
| `/__mock/reshape` (`?on=false` to undo)         | work records arrive wrapped in an object: the account goes unavailable |
| `/__mock/refuse-login` (`?on=false` to undo)    | tokens are revoked and the login refused: the account fails            |
| `/__mock/refuse-commands` (`?on=false` to undo) | every device command answers 1403, as a busy device does               |

```bash
curl -X POST 'http://127.0.0.1:8120/petlibro/__mock/offline?sn=AF0601FAKE000001&minutes=10'
```

The same switches work at start, prefixed with the cloud: `--petlibro-offline=<sn>`, `--petlibro-reshape`, `--petlibro-refuse-login`.
Tests drive the same cloud through `fetch` (`test/mockCloud.ts`).
