# PetLibro provider

Polls PetLibro's cloud (the endpoints the community Home Assistant integration
uses) for device presence and feeder dispenses.

## Developing without a PetLibro device

The replay cloud answers PetLibro's endpoints from the community captures in
[`captures/`](captures/README.md): a One RFID feeder, a Granary 2 Vision, a
Dockstream fountain and a Luma litter box.

1. Start it (port 8125), dispensing on every feeder every 5 minutes:

   ```bash
   npm run fake-cloud:petlibro -w api -- --dispense-every=5
   ```

   It is also the `fake-petlibro` entry in `.claude/launch.json`.

2. Point the dev API at it, in `packages/api/.env`, and restart the API:

   ```bash
   PETLIBRO_API_BASE_URL=http://127.0.0.1:8125
   ```

   The API logs a warning for each PetLibro account while this is set.

3. In the UI, add a PetLibro account with any email and password, register
   the devices discovery offers, and give the feeders a food. Dispenses show up
   as food served at the next poll (every 5 minutes, or at once after an API
   restart).

### Scenarios

Switch them while both run, with a POST to the replay cloud. `GET /` shows its
state.

| Request                                        | What happens                                                           |
| ---------------------------------------------- | ---------------------------------------------------------------------- |
| `/__replay/dispense?sn=…&portions=2`           | files one dispense now (every feeder without `sn`)                     |
| `/__replay/dispense-every?minutes=2`           | files one every 2 minutes; `minutes=0` stops                           |
| `/__replay/offline?sn=…&minutes=10`            | the device reports offline, back after 10 minutes (or `online?sn=…`)   |
| `/__replay/real-info?sn=…&surplusGrain=false`  | sets fields of one device's `realInfo`, as a changed sensor would      |
| `/__replay/reshape` (`?on=false` to undo)      | work records arrive wrapped in an object: the account goes unavailable |
| `/__replay/refuse-login` (`?on=false` to undo) | tokens are revoked and the login refused: the account fails            |

```bash
curl -X POST 'http://127.0.0.1:8125/__replay/offline?sn=AF0601FAKE000001&minutes=10'
```

The same flags work at start: `--offline=<sn>`, `--reshape`, `--refuse-login`.
Tests drive the same cloud through `fetch` (`test/replayCloud.ts`).
