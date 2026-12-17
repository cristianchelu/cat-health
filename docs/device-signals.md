# Device signals

A device's card, its overview tiles and its Home Assistant entities all draw from one list of signals. Every provider maps its device onto the same closed set of keys, `DEVICE_SIGNAL_KEYS` in `packages/shared/src/deviceSignals/scoring.ts`. Each key's comment there says what it means and when to pick it; this page covers what the comments can't: which vendor fields each key reads today, and how the set grows.

## Mapping a vendor field

Pick the key for what the reading means to the owner, never for the vendor's word for it. The vendor's field name stops at the provider: `remainingMatDays` is PETLIBRO's, `drum_liner` is ours.

| Key                 | Read from                                                                                                                                                                                                                                       |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `filter_life`       | PETLIBRO `remainingReplacementDays` over `filterReplacementFrequency`; the ESPHome fountain's filter schedule                                                                                                                                   |
| `desiccant`         | PETLIBRO `remainingDesiccantDays` over `changeDesiccantFrequency`; PetKit `desiccantLeftDays`                                                                                                                                                   |
| `drum_liner`        | PETLIBRO `remainingMatDays`, the Luma's replacement litter mat                                                                                                                                                                                  |
| `deodorizer`        | PetKit `deodorantLeftDays` (the T5's N50) and `purificationLeftDays` (the T6's N60)                                                                                                                                                             |
| `deep_clean`        | PETLIBRO `remainingCleaningDays` over `machineCleaningFrequency`; the ESPHome litter box's deep-clean schedule                                                                                                                                  |
| `water_freshness`   | the ESPHome fountain's water-change schedule                                                                                                                                                                                                    |
| `water_level`       | PETLIBRO `weightPercent`; the ESPHome fountain's level sensor                                                                                                                                                                                   |
| `feeder_fill`       | PETLIBRO `surplusGrain`, sufficient or low; SurePet's bowl fill; PetKit `food` (D4H) and `food1`/`food2` (D4SH), where 0 is empty and 1 low; a D4SH hopper reads empty after a dispense finds no food, until `food_refilled` tells it otherwise |
| `litter_remaining`  | PETLIBRO `warehouseSurplusGrain`; the ESPHome litter box's litter weight; PetKit `sandLack`                                                                                                                                                     |
| `waste_since_scoop` | PETLIBRO `rubbishFullState`; the ESPHome litter box's waste weight; PetKit `boxFull`                                                                                                                                                            |
| `door_fault`        | PETLIBRO `barnDoorError`; PetKit feeders' `errorCode` `blk_d`                                                                                                                                                                                   |
| `device_fault`      | PETLIBRO `deviceStoppedWorking`; any other PetKit `errorCode`                                                                                                                                                                                   |
| `food_jam`          | PETLIBRO `grainOutletState` false (the outlet is blocked)                                                                                                                                                                                       |
| `pump_fault`        | the ESPHome fountain's pump fault sensor                                                                                                                                                                                                        |
| `bowl_missing`      | the ESPHome fountain's bowl sensor                                                                                                                                                                                                              |
| `bin_missing`       | PETLIBRO `rubbishInplaceState`; PetKit T5 `boxState` other than 1                                                                                                                                                                               |
| `battery`           | PetKit feeders' `batteryPower` steps while `pim` is 2, as the app's icon draws them; SurePet's batteries                                                                                                                                        |
| `video_fault`       | Thingino agent `system.streamer_running` and `services.streaming.running`; snapshots and the heartbeat's sub-stream probes that keep coming back empty or 503                                                                                   |

## Words that mean different things

- **Mat:** PETLIBRO's Luma Replacement Litter Mat sits inside the litter basket (`drum_liner`). Its Luma Litter Trapping Mat is a rug in front of the box and reports nothing.
- **Liner:** bin bags are often sold as liners. Only a liner inside the drum is `drum_liner`.
- **Grain:** PETLIBRO's fields say grain for both food (`surplusGrain`) and litter (`warehouseSurplusGrain`).

## Values

- **Levels** are percent where the device measures, or the sensor's own steps where it only tells a few states apart.
- **Countdowns** are days left. A provider passes the cycle length when the device reports it (`filterReplacementFrequency`, `changeDesiccantFrequency`), and the countdown is then scored against its own cycle; without it, on days left.
- **Faults** are on or off. The key names the fault, so a fault carries no word of its own.

## Adding a key

A key is added when a supported device reports something no key covers, never ahead of one. Name it for the concept, so the next brand's device maps onto it too, and give it a comment in `DEVICE_SIGNAL_KEYS` that says when to pick it and what it is not. A thing done on a schedule takes the shared `onSchedule` score rule, and a fault takes `fault`.

PetKit's Crystal Duo calls for the next one, once its provider reads it:

| Key           | What it is                                      | PetKit fields                                                                     |
| ------------- | ----------------------------------------------- | --------------------------------------------------------------------------------- |
| `litter_tray` | the Crystal Duo's replaceable crystal sand disc | `sandTrayLeftDay`, `sandTrayUseCount` of `sandTrayStandardCount`, `sandTrayState` |

The signal itself also needs to grow. A device can hold two of the same part, such as a T5's N50 and its optional N60, which is not read until then, so a signal will carry an optional qualifier: a part we name and translate (pre-filter, main filter), or the vendor's product name shown as is (N60).
