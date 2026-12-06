# Home Assistant

The app publishes its own view of the household to Home Assistant through an MQTT broker, using Home Assistant's MQTT discovery. Home Assistant needs only its stock MQTT integration: every pet and every device shows up as a device there, whichever vendor's hardware feeds it.

Device settings and buttons are published too when the MQTT account has _Accept device commands_ switched on. Nothing in Home Assistant can change the app's own records.

## Setting it up

1. Add an **MQTT** account (Settings › Providers › Add Provider › Services) for the broker Home Assistant uses.
2. Add a **Home Assistant** account (Smart home) and pick that broker.
3. Leave _Discovery prefix_ empty unless Home Assistant was set up with one other than `homeassistant`.
4. To operate devices from Home Assistant, switch on _Accept device commands_ on the MQTT account.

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
| `P/hub/devices/<id>/settings/<key>/set`      | JSON value           | Written by Home Assistant or anyone else; see [Commands](#commands)                                                                                    |
| `P/hub/devices/<id>/actions/<key>/run`       | JSON object          | Written by Home Assistant or anyone else; see [Commands](#commands)                                                                                    |

Everything the app sends is retained, so a Home Assistant restart needs nothing from the app. `hub` is reserved under the prefix: no device publishes there, and the app does not read what it sends there back.

A message is sent only when it differs from the last one sent. The app looks again within two seconds of anything changing through it, and once a minute for what no event announces: device signals, camera pictures, and midnight.

### Pets

An entity exists only when something can feed it. A household with no fountain gets no water entities, where it would otherwise get ones that read unknown forever.

| Group     | Entities                                                                                                           | Exists when                                                     |
| --------- | ------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------- |
| Presence  | Presence (`home`, `outside`, `away`)                                                                               | Always                                                          |
| Weight    | Weight                                                                                                             | The pet has been weighed                                        |
| Litterbox | Litterbox visits today, Urinations today, Defecations today, Last litterbox visit, Last urination, Last defecation | An enabled litterbox exists                                     |
| Water     | Water today, Last drink                                                                                            | Water is tracked and a fountain exists, or a drink is on record |
| Food      | Food today (kcal), Last meal                                                                                       | Food is tracked and a feeder exists, or a meal is on record     |

The "today" entities are totals that restart at local midnight and report when they last did (`last_reset`), so Home Assistant's statistics treat the drop to zero as a new day. Times are real timestamps; an unknown one is unknown, never text.

Readings are entities. Attributes carry what sits beside a reading: why a pet is away (`context`) and since when (`since`), when a weight was taken (`measured_at`), and the targets it is judged against, which are settings rather than readings: `target` on Weight, `target_minimum` and `target_maximum` on Water today and Food today (null while none is set). Counts and amounts carry an icon of their own.

Pets are devices in Home Assistant, not persons. A person counts toward "is anybody home"; a cat should not.

### Devices

Each device gets **Needs attention**, a problem sensor whose attributes say how urgent it is (`level`: `soon`, `now`, or null) and which signals say so (`reasons`). Then one entity per signal it reports, the same ones its card shows in the app, with the app's icon for it: levels and fill as percentages, countdowns in days, faults as problem sensors, counts since the last scoop or clean as increasing totals, and battery, signal strength, storage and last seen as diagnostics. Signal strength and last refreshed are added switched off: they change often and are rarely wanted. Every signal entity has a `tone` attribute (`calm`, `soon`, `now`). A signal the device reports but has not read yet, as just after a restart, keeps its entity with the settings it was last announced with and reads unknown; an entity is taken away only when its device stops reporting the signal.

How each signal is classified (a reading, a fault, or the hardware's own state, and whether it is a level or a count since a reset) is `SIGNAL_MEANINGS` in `shared`, not something the Home Assistant code decides.

A device with a camera, its own or one watching it, also gets **Camera**: the picture the app shows for it, cropped and turned the same way, at most 640 px on its longest side and refreshed once a minute. A live stream is not published.

While the MQTT account accepts commands, a device also gets its controls: a switch, number or select per setting, and a button per action that takes nothing (one per option for an action with a single choice, such as tare left, right or both). An action that asks for confirmation in the app, such as a restart, and settings that need the app's own pickers (bowls, pets) are left to the app. A control the device files under `config` or `diagnostic` (calibration, a bowl's empty weight, an interval set once) is added switched off; the firmware's category is what decides it.

A device that is offline takes its entities unavailable, except Needs attention and Last seen, which are what say so.

### Commands

The MQTT account carries out commands only when _Accept device commands_ is on: anyone who can publish to the broker can then operate the devices. Retained messages are ignored, so a command never runs again on reconnect. Every command goes through the same checks as one from the app, against what the device says it accepts.

- `P/hub/devices/<id>/settings/<key>/set`: the new value as JSON (`true`, `3`, `"slow"`). A bare word that is not JSON is read as that word.
- `P/hub/devices/<id>/actions/<key>/run`: the arguments as a JSON object, or nothing for none (`{"side": "left"}` for tare).

`<key>` is the control's key as the app's device controls name it, e.g. `lid_close_delay`, `tare`, or a key the device declared such as `dev:button.reset_filter`. Nothing is sent back: the device's state topic shows the result. A command that fails is logged by the app.

## What is held back

The Home Assistant account's page lists every pet with its groups, and every device, each with a switch. Switching one off removes those entities from Home Assistant. A pet or device added later is published without revisiting the page. Single entities are Home Assistant's to disable. Entity ids come from the device and entity names (`sensor.luna_water_today`) on first sight; renaming either later does not change them.

## Status

The account uses the same health every account has:

- **Unreachable** while its broker is down, switched off or still starting. It retries on its own and follows the broker back within a minute.
- **Disabled** keeps everything in Home Assistant and shows it unavailable, so names, areas and dashboards set up there survive.
- **Remove from Home Assistant**, offered on a disabled account, clears everything the account announced. Switching it back on adds it all again as new.

Accounts cannot be removed in the app yet. If a broker is abandoned while something is still announced on it, delete those devices in Home Assistant.
