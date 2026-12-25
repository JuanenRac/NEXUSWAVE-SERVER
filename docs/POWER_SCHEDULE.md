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

A fault (a critical alarm of the node, or a latched fault it reports), an open interlock and mute (of the node or of the programme) hold the level at 0 W at once, with that `reason`; when they end the level comes back with the ramp.

A node holds the timetable only while its last `transmitter.status` is fresh (3 minutes). When it goes silent, what it reported, the interlock included, and its critical alarms stop holding, and the timetable resumes by itself without waiting for a good report. The interlock protection is at the node, which refuses power while its interlock is open whatever the server asks. A node that reports less often than every 3 minutes holds the timetable only for part of the time. The mute of the programme stays until it is switched off.

## Maximum of the node

A power above the maximum the node reports (`power_max_w`) is limited to it: the timetable runs under that maximum, and a setpoint by hand is sent with it. The status and the answer of the order then carry `limited` with `requested_w` and `max_w`, and the console shows it. Until the node has reported a maximum, the node limits the order itself.

## Orders to the node

With `send` on and the node online, an order goes out when the level changes (during a ramp up, at most every 5 s), after 30 s without an answer or when the node reports another setpoint (it restarted), and after 60 s when it was refused. The node applies its own maximum too (`set max_power_w` on the node), which wins over anything asked here. `order` in the answer carries the last one and its result.

One setpoint by hand, without a timetable: `POST /api/v1/nodes/{node_id}/power` with `power_w` (administrator or technician). It answers `409` while the timetable sends (use its `override`) and while the node is held, except for 0 W.

The answer carries `level_w`, the `reason`, the `next` change, what the node reported (`node`) and the last `changes` with their reason, kept across restarts. The timetables are part of the encrypted backup.
