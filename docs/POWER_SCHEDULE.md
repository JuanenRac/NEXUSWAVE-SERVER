# Power timetable

The power a transmitter should have along the week. **Simulation only:** no node reports its power or takes an order for it, so the server computes a level and sends nothing. It never switches RF on.

`GET` and `PUT /api/v1/nodes/{node_id}/power-schedule` (schema `PowerSchedule`, `docs/contract/`). Reading is like the other reads; changing needs an administrator or a technician.

| Field | What it does |
|---|---|
| `enabled` | off by default: nothing is computed |
| `max_w` | the configured maximum; no power asked goes over it |
| `default_w` | outside every slot |
| `slots` | `power_w` from `from` to `to`, on `days` (none: every day), optionally between `date_from` and `date_to`; a dated slot goes first, then the lower `priority`; a slot may be switched off |
| `ramp_s` | seconds a change takes (0 to 600) |
| `override` | a power chosen by hand until a moment |

The clock and time zone are those of the server. While the clock is not set (`clock_ok` false) the level stays as it is. The answer carries `level_w`, the `reason`, the `next` change and the last `changes`; each change of a timetable is in the audit log.

## What a node needs

An order to set the power, with the answer of the node, and its reading back. The node applies its own maximum, and its interlock, mute and fault states come first: the order only asks.
