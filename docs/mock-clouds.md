# Mock vendor clouds

`npm run mock-clouds -w api` serves a mock of PetKit's cloud and one of PETLIBRO's on one port, 8120 by default: PetKit under `/petkit`, PETLIBRO under `/petlibro`, and a control panel at `/`. The API talks to them as it would to the vendors, so PetKit and PETLIBRO flows run end to end without the hardware or a vendor account.

The mocks answer from captured replies (see each provider's `captures/README.md`):

| Cloud    | Devices                                                                                                             |
| -------- | ------------------------------------------------------------------------------------------------------------------- |
| PetKit   | T5 and T6 litter boxes, D4H and D4SH camera feeders, a D4S feeder and an Eversweet 3 Pro fountain (`70301`–`70306`) |
| PETLIBRO | One RFID feeder, Granary 2 Vision feeder, Dockstream fountain and Luma litter box (serials with `FAKE` in them)     |

PetKit's MQTT and Agora live video are not mocked.

How the mock server itself is built is in [`packages/api/test/helpers/mockCloud/README.md`](../packages/api/test/helpers/mockCloud/README.md).

## The control panel

Open `http://127.0.0.1:8120` in a browser. It has a tab per cloud, and on each:

- the `.env` line that points the API at that cloud, with a Copy button;
- the account-wide switches: refuse login, reshape records, and the scenario controls that take no device (dispense every N minutes, expire sessions, refuse commands);
- a card per device, with its model and id, an _On the account_ and an _Online_ switch, its event buttons (dispense, pet eats, pet visits), its sensor presets, and _All fields_, a JSON editor for every field the device reports;
- the last 80 requests and control results.

The panel refreshes itself. Everything it does is a `POST` to `/<cloud>/__mock/<control>`, listed with its parameters in the provider READMEs' scenario tables: [PetKit](../packages/api/src/services/devices/providers/petkit/README.md#scenarios), [PETLIBRO](../packages/api/src/services/devices/providers/petlibro/README.md#scenarios). `GET /` without a browser answers every cloud's state as JSON.

## Alongside the everyday dev setup

This points the dev API (`npm run dev`, port 3000, `data/database.sqlite`) at the mocks.

1. Start the mock clouds, here with a dispense on every feeder every 5 minutes:

   ```bash
   npm run mock-clouds -w api -- --petkit-feed-every=5 --petlibro-dispense-every=5
   ```

   It prints each cloud's base URL and device ids, then `control panel on http://127.0.0.1:8120`. The same command is the `mock-clouds` entry in `.claude/launch.json`. The start flags:

   | Flag                                               | Effect                                               |
   | -------------------------------------------------- | ---------------------------------------------------- |
   | `--port=8121`                                      | serves on another port (default 8120)                |
   | `--petkit-feed-every=N`                            | every PetKit camera feeder dispenses every N minutes |
   | `--petlibro-dispense-every=N`                      | every PETLIBRO feeder dispenses every N minutes      |
   | `--petlibro-offline=<serial>`                      | that PETLIBRO device starts offline                  |
   | `--petkit-refuse-login`, `--petlibro-refuse-login` | logins are refused from the start                    |
   | `--petkit-reshape`, `--petlibro-reshape`           | records arrive in a shape the provider rejects       |

2. Add the two base URLs to `packages/api/.env`:

   ```bash
   PETKIT_API_BASE_URL=http://127.0.0.1:8120/petkit
   PETLIBRO_API_BASE_URL=http://127.0.0.1:8120/petlibro
   ```

   Every PetKit and PETLIBRO account in the database talks to the mock while these are set, including real ones: their real devices are missing from the mock's list and read as unknown.

3. Restart the API. `node --watch` does not watch `.env`, so stop `npm run dev` and start it again. The API logs one line per account, such as `PetKit account 4 talks to http://127.0.0.1:8120/petkit, not the PetKit cloud`.

4. In the UI, open Settings › Providers › Add Provider, pick PetKit or PETLIBRO, and enter any email and password (PETLIBRO accepts up to 18 characters; its region is US).

5. On the _Discover devices_ step, register the devices it offers. PetKit's D4S and fountain are listed as unsupported.

6. Drive the devices from the panel. The API sees a change at its next poll: PetKit's every minute (it has no MQTT against the mock), PETLIBRO's every 5 minutes. An account polls at once on a reload:

   ```bash
   curl -X POST http://127.0.0.1:3000/api/devices/accounts/<account id>/reload
   ```

To go back to the real clouds, remove the two lines from `packages/api/.env` and restart the API. Stop the mock clouds with Ctrl+C.

## A throwaway demo

This runs a second API and UI with their own database and media folder, beside the everyday servers on 3000 and 5173, which it does not touch. Each server gets its own terminal; the paths and ports are examples.

1. Start a mock on its own port, so its state is separate from any other mock:

   ```bash
   npm run mock-clouds -w api -- --port=8121
   ```

2. Create the scratch database and seed it with three days of demo data:

   ```bash
   export DEMO=/tmp/cat-health-demo
   export SQLITE_PATH=$DEMO/database.sqlite MEDIA_PATH=$DEMO/media MEDIA_TEMP_PATH=$DEMO/temp
   npm run migrate -w api
   npm run seed:demo -w api -- --days 3
   ```

   `MEDIA_PATH` matters as much as `SQLITE_PATH`: the seed writes pet avatars under `$MEDIA_PATH/pets/<id>`, and with `--force` deletes that folder, so without it the seed overwrites the dev database's avatars.

3. In the same terminal, start the API on another port, pointed at the mock:

   ```bash
   PORT=3001 ACCOUNT_OVERRIDES= \
     PETKIT_API_BASE_URL=http://127.0.0.1:8121/petkit \
     PETLIBRO_API_BASE_URL=http://127.0.0.1:8121/petlibro \
     npm run start -w api
   ```

   Values on the command line win over `packages/api/.env`, which only fills what is not set; `ACCOUNT_OVERRIDES=` keeps an override file named there off the demo's accounts.

4. In another terminal, start a UI that proxies to it:

   ```bash
   API_PROXY_TARGET=http://127.0.0.1:3001 npm run start -w ui -- --port 5174
   ```

   Open `http://localhost:5174` and add the accounts as in the steps above, or from the command line:

   ```bash
   curl -X POST http://127.0.0.1:3001/api/devices/accounts -H 'content-type: application/json' \
     -d '{"provider":"petkit","name":"PetKit mock","config":{"username":"cat@example.com","password":"mock"}}'
   curl -X POST http://127.0.0.1:3001/api/devices/accounts -H 'content-type: application/json' \
     -d '{"provider":"petlibro","name":"PETLIBRO mock","config":{"email":"cat@example.com","password":"mock","region":"US"}}'
   curl http://127.0.0.1:3001/api/devices/accounts/<account id>/discover
   ```

To throw it away, stop the three servers with Ctrl+C and delete the folder:

```bash
rm -rf /tmp/cat-health-demo
```

## Testing flows

Each flow is a panel control; the provider READMEs' scenario tables give the matching request and parameters.

- **Adding and removing a device.** _On the account_ off takes a device off the vendor account: discovery stops offering it, and a registered one reads as unknown at the next poll. On puts it back.
- **Offline and online.** _Online_ off reports the device offline; PETLIBRO's _Offline for_ brings it back after N minutes.
- **Login refused.** _Refuse login_ ends the sessions and refuses the next login. A PETLIBRO account then shows as failed with _Retry now_. PetKit's _Expire sessions_ ends the sessions without refusing, as a login on the phone does.
- **Commands refused.** PETLIBRO's _Refuse commands_ makes the feeder reject writes: _Feed now_ fails with the vendor's error.
- **Sensor presets.** Each model has its own: hopper empty, low or full, food jammed, door blocked, desiccant due, on battery, litter low, bin full or out, filter due and more. _All fields_ sets anything else.
- **Events.** _Dispense_ files a feed now; _Dispense every_ repeats it. PetKit also has _Pet eats_ on a feeder and _Pet visits_ on a litter box; its cloud pet ids are `70201` and `70202`. Each shows up at the next poll as food served, a meal, or a litter box visit with a weight.
- **Device actions.** The mocks answer the writes the providers send. PetKit's _Food refilled_ is offered while a hopper reads empty or low, and sets it full. PETLIBRO feeders take _Feed now_ and _Desiccant replaced_, and the Granary 2 Vision _Zero scale_.
- **Reshaped records.** _Reshape records_ answers records in a shape the provider does not accept, as after a vendor API change.

## Troubleshooting

- **PETLIBRO discovery fails with `PetLibro /member/auth/login failed (404)`.** The base URL ends in a slash: PETLIBRO requests then go to `//member/auth/login`, which the panel's log shows as a 404. Use `http://127.0.0.1:8120/petlibro`. PetKit's base URL works with or without the slash.
- **Adding a PETLIBRO account through the API answers `Invalid configuration`.** Its `region` must be `US`, and the password at most 18 characters. Any email and password are accepted otherwise, by both mocks.
- **A warning per account at every start.** `… talks to http://…, not the PetKit cloud` is logged for each account while a base URL is set.
- **`PetKit MQTT config unavailable` in the API log.** The mock has no MQTT; the PetKit account polls every minute instead.
- **The same visits are imported again.** The mock moves its captured events to the time it starts, so after a restart the litter box visits are new to the API and land a second time.
- **The demo's seeded devices log connection errors.** They are ESPHome devices with no hardware behind them.
- **Nothing changes in the app.** The change waits for the next poll; reload the account (step 6 above) to see it at once.
