# Power timetable

The power a transmitter should have along the week, and what comes before it. It never switches RF on. Tried with simulated nodes only; no transmitter is driven.

`GET` and `PUT /api/v1/nodes/{node_id}/power-schedule` (schema `PowerSchedule`, `docs/contract/`). Reading is like the other reads; changing needs an administrator or a technician.

| Field | What it does |
|---|---|
| `enabled` | off by default: nothing is computed |
| `max_w` | the configured maximum; no power asked goes over it |
| `default_w` | outside every slot |
| `slots` | `power_w` from `from` to `to`, on `days` (none: every day), optionally between `date_from` and `date_to`; a dated slot goes first, then the lower `priority`; a slot may be switched off |
| `ramp_s` | seconds a change takes (0 to 600) |
| `override` | a power chosen by hand until a moment |
| `mute` | off by default: holds the power at 0 W |
| `send` | off by default: the level goes to the node as `transmitter.power.set` |

The clock and time zone are those of the server. While the clock is not set (`clock_ok` false) the level stays as it is.

## What comes before the timetable

A fault (a critical alarm of the node, or a latched fault it reports), an open interlock and mute (of the node or of the programme) hold the level at 0 W at once, with that `reason`; when they end the level comes back with the ramp. What the node last reported is kept until it says otherwise or the timetable is saved again.

## Orders to the node

With `send` on and the node online, an order goes out when the level changes (during a ramp up, at most every 5 s), after 30 s without an answer or when the node reports another setpoint (it restarted), and after 60 s when it was refused. The node applies its own maximum (`set max_power_w` on the node), which wins over anything asked here. `order` in the answer carries the last one and its result.

One setpoint by hand, without a timetable: `POST /api/v1/nodes/{node_id}/power` with `power_w` (administrator or technician). It answers `409` while the timetable sends (use its `override`) and while the node is held, except for 0 W.

The answer carries `level_w`, the `reason`, the `next` change, what the node reported (`node`) and the last `changes` with their reason, kept across restarts. The timetables are part of the encrypted backup.
