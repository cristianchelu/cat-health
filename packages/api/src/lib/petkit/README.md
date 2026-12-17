# PetKit API library (in-repo port)

TypeScript port of [py-petkit-api](https://github.com/Jezza34000/py-petkit-api) and selected slices from [homeassistant_petkit](https://github.com/Jezza34000/homeassistant_petkit). The code is **adapted to idiomatic TypeScript** — we keep upstream attribution and API behavior, not Python structure or naming.

**This is not an official PetKit SDK.** It is an unofficial, reverse-engineered client used only by the `petkit` device provider in this monorepo.

## Upstream mapping

Each path follows its upstream file at the commit named; anything upstream
changed after that has not been ported. Commits are in
[py-petkit-api](https://github.com/Jezza34000/py-petkit-api) (`pp`) and
[homeassistant_petkit](https://github.com/Jezza34000/homeassistant_petkit) (`ha`).

| This path                                           | Upstream                                           | Follows                                          |
| --------------------------------------------------- | -------------------------------------------------- | ------------------------------------------------ |
| `client/PetKitClient.ts`, `client/PetKitRequest.ts` | `pypetkitapi/client.py`                            | `pp` a7b9243e, plus error 703 from `pp` ee6d1d70 |
| `devices/apiRoutes.ts`                              | `pypetkitapi/feeder_container.py` (`get_endpoint`) | `pp` ee6d1d70 (2d399acbf5, 241eeb5093)           |
| `const/*`                                           | `pypetkitapi/const.py`                             | `pp` a7b9243e                                    |
| `types/*`                                           | `pypetkitapi/containers.py`, `*_container.py`      | `pp` a7b9243e                                    |
| `types/feeder.ts` (dispense outcome)                | `custom_components/petkit/schedule.py`             | `ha` 9dc67a80 (unchanged since 33abbe2ec4)       |
| `utils/regionServers.ts`                            | `pypetkitapi/client.py`                            | `pp` a7b9243e                                    |
| `utils/timezone.ts`                                 | `pypetkitapi/utils.py`                             | `pp` a7b9243e                                    |
| `mqtt/*`                                            | `custom_components/petkit/iot_mqtt.py`             | `ha` 9dc67a80 (TLS from 631bce2f5b)              |
| `streaming/*`                                       | `custom_components/petkit/agora_*.py`              | `ha` 9dc67a80                                    |
| `media/*`                                           | `pypetkitapi/media.py`                             | `pp` a7b9243e                                    |

Full commits: `pp` a7b9243e540c056837d1fd00cd2788c8eb6d293f and
ee6d1d7074783152037d049e61acf5213d46501b; `ha`
0796896e3d58745f5ae4b7aa0ae75a80e378f79f (first port) and
9dc67a80c7ded90ec978004d5af989981ef330ea.

## Consumers

Only `packages/api/src/services/devices/providers/petkit/` should import from this library.

## Tests

```bash
npm run test:file -w api -- src/lib/petkit/test/*.test.ts src/services/devices/providers/petkit/test/*.test.ts
```
