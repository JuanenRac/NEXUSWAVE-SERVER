# Main and backup chain

The server answers the five routes of `/api/v1/redundancy` of the contract (see [ROUTES.md](ROUTES.md)). The switch rules, health of the legs, locks and settings are those of NEXUSWAVE-CORE (`docs/REDUNDANCY.md` there), ported in `src/redundancy/controller.ts`; `tests/redundancy_cases.json` holds calls and the answers that NEXUSWAVE-CORE gave for them.

**An order or a switchover only changes which leg is selected. Nothing is sent to a transmitter and RF is never switched on.**

## What feeds it

No node reports the legs yet, so there is only a simulation. With `NEXUSWAVE_SIMULATE_CHAIN=1` there is one chain, `program-sim`: the link of its main leg is lost from second 60 to second 90 of each ten minutes, so the controller leaves it for the backup and, with automatic return off, stays there. Without that setting the list is empty and the routes of a chain answer `404`. Nothing here was measured and no equipment has been tried.

The state and the events are kept in memory only: a restart starts again.

## Settings

`NEXUSWAVE_REDUNDANCY_CONFIG` names a JSON file with any of the settings of NEXUSWAVE-CORE, for example `{"switch_hold_off_ms": 3000}`. What is left out keeps its default; an unknown name or a value out of range stops the server at start. `automatic_return` is `false` unless the file sets it.

## Who may give an order

An account with the role administrator, technician or operator, or the administrator token. Each order is written to the audit log.
