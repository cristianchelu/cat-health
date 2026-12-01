# Home Assistant

The app publishes its own view of the household to Home Assistant through an MQTT broker, using Home Assistant's MQTT discovery. Home Assistant needs only its stock MQTT integration: every pet and every device shows up as a device there, whichever vendor's hardware feeds it.

It is one-way. Nothing in Home Assistant can change anything in the app.

## Setting it up

1. Add an **MQTT** account (Settings › Providers › Add Provider › Services) for the broker Home Assistant uses.
2. Add a **Home Assistant** account (Smart home) and pick that broker.
3. Leave _Discovery prefix_ empty unless Home Assistant was set up with one other than `homeassistant`.

Two installations on one broker need different MQTT _topic prefixes_; the prefix is also what keeps their Home Assistant identifiers apart.

## What is published

`P` is the MQTT account's topic prefix (default `cathealth`), `D` the discovery prefix, `N` the prefix with anything but letters, digits, `_` and `-` replaced by `_`.

| Topic                                        | Payload              | Notes                                                                                                                                                  |
| -------------------------------------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `P/hub/connections/<client id>/availability` | `online` / `offline` | Owned by the MQTT account; `offline` is also its last will. Named for the client id, so a second installation listening on the same prefix has its own |
| `P/hub/publishers/<account id>/availability` | `online` / `offline` | Whether the Home Assistant account is publishing                                                                                                       |
| `D/device/N_hub/config`                      | discovery JSON       | The hub device every other device is reached `via`                                                                                                     |
| `D/device/N_pet_<id>/config`                 | discovery JSON       | One per open profile                                                                                                                                   |
| `D/device/N_device_<id>/config`              | discovery JSON       | One per enabled device                                                                                                                                 |
| `P/hub/pets/<id>/state`                      | JSON                 | Every value of the pet's entities, plus `day_start`                                                                                                    |
| `P/hub/devices/<id>/state`                   | JSON                 | Every value of the device's entities, plus `availability`                                                                                              |
| `P/hub/devices/<id>/camera`                  | JPEG bytes           | What the device's camera shows, cropped and turned as in the app                                                                                       |

Everything is retained, so a Home Assistant restart needs nothing from the app. `hub` is reserved under the prefix: no device publishes there, and the app does not read what it sends there back.

A message is sent only when it differs from the last one sent. The app looks again within two seconds of anything changing through it, and once a minute for what no event announces: device signals, camera pictures, and midnight.

### Pets

An entity exists only when something can feed it. A household with no fountain gets no water entities, where it would otherwise get ones that read unknown forever.

| Group     | Entities                                                                                                           | Exists when                                                     |
| --------- | ------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------- |
| Presence  | Presence (`home`, `outside`, `away`), Presence since                                                               | Always                                                          |
| Weight    | Weight, Target weight (when one is set)                                                                            | The pet has been weighed                                        |
| Litterbox | Litterbox visits today, Urinations today, Defecations today, Last litterbox visit, Last urination, Last defecation | An enabled litterbox exists                                     |
| Water     | Water today, Last drink, Water target minimum and maximum                                                          | Water is tracked and a fountain exists, or a drink is on record |
| Food      | Food today (kcal), Last meal, Food target minimum and maximum                                                      | Food is tracked and a feeder exists, or a meal is on record     |

The "today" entities are totals that restart at local midnight and report when they last did (`last_reset`), so Home Assistant's statistics treat the drop to zero as a new day. Times are real timestamps; an unknown one is unknown, never text.

Values an automation would read are entities. Attributes carry metadata only: why a pet is away (`context`), when a weight was taken (`measured_at`).

Pets are devices in Home Assistant, not persons. A person counts toward "is anybody home"; a cat should not.

### Devices

Each device gets **Needs attention** (a problem sensor, with the reasons as an attribute) and **Attention level** (`ok`, `soon`, `now`), then one entity per signal it reports, the same ones its card shows in the app: levels and fill as percentages, countdowns in days, faults as problem sensors, battery, signal strength and last seen as diagnostics.

A device with a camera, its own or one watching it, also gets **Camera**: the picture the app shows for it, cropped and turned the same way, at most 640 px on its longest side and refreshed once a minute. A live stream is not published.

A device that is offline takes its entities unavailable, except the two attention entities and Last seen, which are what say so.

## What is held back

The Home Assistant account's page lists every pet with its groups, and every device, each with a switch. Switching one off removes those entities from Home Assistant. A pet or device added later is published without revisiting the page. Single entities are Home Assistant's to disable.

## Status

The account uses the same health every account has:

- **Unreachable** while its broker is down, switched off or still starting. It retries on its own and follows the broker back within a minute.
- **Disabled** keeps everything in Home Assistant and shows it unavailable, so names, areas and dashboards set up there survive.
- **Remove from Home Assistant**, offered on a disabled account, clears everything the account announced. Switching it back on adds it all again as new.

Accounts cannot be removed in the app yet. If a broker is abandoned while something is still announced on it, delete those devices in Home Assistant.
