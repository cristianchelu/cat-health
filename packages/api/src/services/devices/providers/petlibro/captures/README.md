# PetLibro captures

Replies from PetLibro's cloud that owners posted on the community Home
Assistant integration, [jjjonesjr33/petlibro](https://github.com/jjjonesjr33/petlibro)
(code baseline `132e68d22898467b6b7da9db46e1d8da056a0d31`). Nobody here owns
PetLibro hardware, so these are the closest thing to the cloud we have. The
replay cloud (`../test/replayCloud.ts`) serves them, and
`../test/captures.test.ts` runs every one through `PetLibroClient`.

All were collected on 2026-12-16.

## Kinds

- **captured**: a whole reply, as the poster pasted it.
- **excerpt**: a real reply the poster cut down to some fields.
- **documented**: written up in upstream's `docs/api-documentation.md`, not pasted raw.
- **reconstructed**: the code and message come from log lines; the rest of the envelope is assumed.
- **assembled**: field names the community integration's code reads; the values are made up.

## Files

| File                                     | Model                                 | Kind          | Source                                                                                                                       | Posted     |
| ---------------------------------------- | ------------------------------------- | ------------- | ---------------------------------------------------------------------------------------------------------------------------- | ---------- |
| `work-record-list.plaf301.json`          | One RFID Smart Feeder (PLAF301)       | captured      | [#37 comment](https://github.com/jjjonesjr33/petlibro/issues/37#issuecomment-2499188035), app traffic                        | 2024-11-25 |
| `device-list-item.plaf301.json`          | One RFID Smart Feeder (PLAF301)       | excerpt       | [#193 comment](https://github.com/jjjonesjr33/petlibro/issues/193#issuecomment-3685355625), integration data                 | 2025-12-23 |
| `device-realinfo.plaf203.json`           | Granary Smart Camera Feeder (PLAF203) | captured      | [#4 comment](https://github.com/jjjonesjr33/petlibro/issues/4#issuecomment-2599652556), app traffic                          | 2025-01-18 |
| `device-list.plwf105.json`               | Dockstream Smart Fountain (PLWF105)   | excerpt       | [#3 comment](https://github.com/jjjonesjr33/petlibro/issues/3#issuecomment-2423549994), debug log                            | 2024-10-18 |
| `device-realinfo.plwf105.json`           | Dockstream Smart Fountain (PLWF105)   | captured      | same comment as above, debug log                                                                                             | 2024-10-18 |
| `device-realinfo.pllb001.json`           | Luma Smart Litter Box (PLLB001)       | excerpt       | [#281](https://github.com/jjjonesjr33/petlibro/issues/281), debug log                                                        | 2026-10-02 |
| `pet-list.json`                          | account                               | captured      | [#92 comment](https://github.com/jjjonesjr33/petlibro/issues/92#issuecomment-2954145529), app traffic                        | 2025-06-08 |
| `data-realinfo.plaf205.json`             | Granary 2 Vision (PLAF205)            | documented    | `docs/api-documentation.md` at the baseline, "Granary 2 Vision bowl telemetry"                                               | 2026-12    |
| `login.json`                             | account                               | documented    | `docs/api-documentation.md` at the baseline, `POST /member/auth/login`                                                       | 2026-12    |
| `login.illegal-password.json`            | account                               | reconstructed | [#16](https://github.com/jjjonesjr33/petlibro/issues/16), [#40](https://github.com/jjjonesjr33/petlibro/issues/40) log lines | 2024-10-30 |
| `device-realinfo.pllb001.assembled.json` | Luma Smart Litter Box (PLLB001)       | assembled     | `devices/litterboxes/luma_smart_litter_box.py` at the baseline                                                               | 2026-12    |
| `data-realinfo.pllb001.assembled.json`   | Luma Smart Litter Box (PLLB001)       | assembled     | `devices/litterboxes/luma_smart_litter_box.py` at the baseline                                                               | 2026-12    |

Notes on individual files:

- `device-list.plwf105.json`: the log line is a Python `repr`, converted to
  JSON. The poster cut the list after its first device.
- `device-list-item.plaf301.json`: the integration's record for the device,
  which starts as the `/device/device/list` entry and gains fields from later
  reads. It is an item, not an envelope.
- `device-realinfo.pllb001.json`: the poster kept "relevant fields only". The
  envelope around it is ours.

## Redaction

Every serial, MAC, member, pet and record id, RFID tag, Wi-Fi name, device or
pet name, share id, image id, custom audio URL and `cameraAuthInfo` was
replaced with an obvious invention: serials read `…FAKE…`, the MAC is from the
documentation range `00:00:5E:00:53:xx`, member ids start at `70001`, and pets
are Pixel and Biscuit (also inside the work records' `content` text). Time
zones, firmware versions, timestamps and the product icon URLs are kept as
posted.

## The replayed household

The replay cloud lists four devices. Where a model has no capture of an
endpoint, it serves the nearest one with the serial changed:

| Device                    | Listing                                | `realInfo`                                  | `data/data/realInfo`  | Work records         |
| ------------------------- | -------------------------------------- | ------------------------------------------- | --------------------- | -------------------- |
| One RFID Smart Feeder     | `device-list-item.plaf301.json`        | borrowed from PLAF203                       | none (answers `null`) | captured             |
| Granary 2 Vision          | assembled (no listing has been posted) | borrowed from PLAF203                       | documented            | none until dispensed |
| Dockstream Smart Fountain | `device-list.plwf105.json`             | captured                                    | none (answers `null`) | not asked for        |
| Luma Smart Litter Box     | assembled from the model #281 names    | excerpt, with the assembled fields under it | assembled             | not asked for        |

Replay moves the captured work records forward so the newest lands at the
moment the cloud starts. Scripted dispenses copy the captured
`GRAIN_OUTPUT_SUCCESS` record. A device taken offline answers `online: false`;
no offline reply has been posted.
