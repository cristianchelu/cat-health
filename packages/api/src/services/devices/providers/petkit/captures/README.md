# PetKit fake cloud replies

No PetKit reply has been captured from a real account here. These are built
from two sources the PetKit port already trusts, and every identifier in them is
invented:

- **model**: py-petkit-api's response models at
  [`a7b9243e`](https://github.com/Jezza34000/py-petkit-api/tree/a7b9243e540c056837d1fd00cd2788c8eb6d293f/pypetkitapi),
  the commit `src/lib/petkit/` is ported from. Every field a model declares is
  present under its wire alias, as a typed placeholder (`0`, `""`, `false`)
  unless a value is given below. Fields the library fills in itself
  (snake_case, no alias) are left out.
- **fixture**: the PetKit test fixtures in `src/lib/petkit/test/fixtures/`, of
  unknown origin, after their real-looking ids were replaced.

Values the provider or the UI reads (ids, names, serials, power, battery, food
levels, desiccant, waste bin, deodorizer, Wi-Fi signal, filter, status) are set
by hand. The numeric `type` ids are invented and only
have to agree between the roster, the family list and the catalog.

| File                        | Endpoint                                 | Source                                                                                               |
| --------------------------- | ---------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `region-servers.json`       | `GET v1/regionservers`                   | fixture `region-servers.json`; the fake points every gateway at itself                               |
| `login.json`                | `POST user/login`                        | fixture `login-response.json`; the fake mints the session id and its time                            |
| `family-list.json`          | `GET group/family/list`                  | fixture `family-list-response.json` shape; devices and pets per `containers.py` `Device` / `Pet`     |
| `device-roster.json`        | `POST discovery/device_roster_v2`        | fixture `device-roster-v2-response.json` shape; lists the fountain, which the family list leaves out |
| `device-catalog.json`       | `GET device/getPetkitDevices`            | model `containers.py` `DeviceModelInfo`; labels are the products' marketing names                    |
| `t5-detail.json`            | `POST t5/device_detail`                  | model `litter_container.py` `Litter`, under fixture `litter-detail.json`                             |
| `t6-detail.json`            | `POST t6/device_detail`                  | as above                                                                                             |
| `d4h-detail.json`           | `POST d4h/device_detail`                 | model `feeder_container.py` `Feeder`, under fixture `feeder-detail.json`                             |
| `d4sh-detail.json`          | `POST d4sh/device_detail`                | as above                                                                                             |
| `d4s-detail.json`           | `POST d4s/device_detail`                 | as above (no camera)                                                                                 |
| `w5-device-data.json`       | `POST w5/deviceData`                     | model `water_fountain_container.py` `WaterFountain`, BLE-fountain fields only (see below)            |
| `feeder-records.json`       | `POST d4h/getDeviceRecord`, `d4sh/…`     | fixture `feeder-eat-records.json`                                                                    |
| `litter-visit-records.json` | `POST t5/getDeviceRecordRelease`, `t6/…` | fixture `litter-visit-records.json`                                                                  |
| `pet-out-graph.json`        | `POST t5/getPetOutGraph`, `t6/…`         | fixture `pet-out-graph.json`                                                                         |

`WaterFountain` is one model for every fountain family. The W5 reply keeps its
top-level fields and the light, do-not-disturb, battery and smart-mode
settings, and leaves out the `state` block the model documents as the
Eversweet Ultra AI's, plus the camera, heater, tank and flush settings that
[homeassistant_petkit](https://github.com/Jezza34000/homeassistant_petkit/tree/0796896e3d58745f5ae4b7aa0ae75a80e378f79f)
only reads on the Ultra (`only_for_types=[W7H]`). Which of the kept fields a W5
actually sends is not known.

The fake moves record times forward so the newest lands when it starts, and
files each record under the device that is asked.

## A live capture

`npm run capture:petkit -w api` records what PetKit answers for a real account
(read endpoints only) into the gitignored `data/petkit-captures/`, and
`npm run redact:petkit -w api -- <dir>` rewrites its identifiers. None has been
committed yet.
