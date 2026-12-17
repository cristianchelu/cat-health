# PetKit provider

Polls PetKit's cloud for camera litter boxes (T5, T6, T7) and camera feeders
(D4H, D4SH), and listens on PetKit's MQTT for changes. The client is a port of
py-petkit-api in `src/lib/petkit/`.

## Developing without PetKit devices

The mock cloud answers the region lookup, login and every read the provider
polls, from the replies in [`captures/`](captures/README.md). It has two litter
boxes (T5, T6), three feeders (D4H and D4SH with cameras, D4S without) and an
Eversweet 3 Pro UVC fountain. MQTT and Agora live video are not mocked.

1. Start the mock clouds (port 8120), with a dispense on every camera feeder
   every 5 minutes:

   ```bash
   npm run mock-clouds -w api -- --petkit-feed-every=5
   ```

   It is also the `mock-clouds` entry in `.claude/launch.json`.

2. Point the dev API at it, in `packages/api/.env`, and restart the API:

   ```bash
   PETKIT_API_BASE_URL=http://127.0.0.1:8120/petkit
   ```

   While this is set, PetKit accounts log in afresh at the mock instead of
   reusing a stored session, and the API logs a warning for each.

3. In the UI, add a PetKit account with any email and password and register
   the devices discovery offers.

### Scenarios

Open http://127.0.0.1:8120 in a browser for the control panel: every scenario
below, plus taking devices off the account, switching them offline and setting
their sensors. The same switches answer a POST; `GET /` without a browser
shows the state. The requests below go to `http://127.0.0.1:8120/petkit`. `id` is a device id
(`70301`–`70306`); leaving it out acts on every device of that kind.

| Request                                      | What happens                                     |
| -------------------------------------------- | ------------------------------------------------ |
| `/__replay/feed?id=…&amount=20`              | a feeder finishes a dispense now                 |
| `/__replay/feed-every?minutes=2`             | one every 2 minutes; `minutes=0` stops           |
| `/__replay/eat?id=…&pet=70201&seconds=60`    | a pet ate at a feeder, ending now                |
| `/__replay/visit?id=…&pet=70201&weight=4300` | a pet left a litter box now                      |
| `/__replay/state?id=…&food1=0`               | sets fields of a device's detail `state`         |
| `/__replay/account?id=…&on=false`            | takes a device off the account (`on=true` back)  |
| `/__replay/online?id=…&on=false`             | the device reports offline (`pim` 0)             |
| `/__replay/expire-session`                   | ends every session, as a login on the phone does |
| `/__replay/refuse-login` (`?on=false`)       | sessions end and logins are refused              |
| `/__replay/reshape` (`?on=false`)            | records arrive as objects where lists were       |

Tests drive the same cloud through `fetch` (`test/mockCloud.ts`).
