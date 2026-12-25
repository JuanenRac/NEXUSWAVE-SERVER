# Audio automation

The server answers the operations of `/api/v1/automation` of the contract (see [ROUTES.md](ROUTES.md)): timed changes of source and profile, silence fallback, manual override and history.

**Simulation only, and only a selection.** The result is which source and profile are selected. Nothing applies it: no order goes to a node or a transmitter, and RF is never switched on. No node reports the level of a source yet. Nothing here was measured and no equipment has been tried.

It is off unless `NEXUSWAVE_SIMULATE_AUTOMATION=1`. Without it `GET /api/v1/automation` answers `{"available": false, "simulated": false}` and the other operations answer `404`.

## Schedule

One JSON document, read with `GET /api/v1/automation/schedule` and replaced whole with `PUT` by an administrator or a technician. It carries the `revision` that was read; when someone else saved first the answer is `409` `conflict`.

| Field | Meaning |
|---|---|
| `time_zone` | IANA name, such as `Europe/Madrid`; `UTC` at first |
| `sources`, `profiles` | 1 to 32 of each, with `id` and `name` |
| `default` | source and profile when no entry holds |
| `entries` | up to 200; each has `days` (weekly) or `date` (once), `start`, `end`, `source`, `profile` |
| `silence` | `enabled` (off at first), `threshold_dbfs`, `after_ms`, `recover_after_ms`, `fallback_source` |

* `start` and `end` are wall clock times `HH:MM`. An `end` earlier than `start` is on the next day; both equal is refused.
* A dated entry wins over a weekly one. Two entries of the same kind may not overlap: the document is refused.
* When the clocks jump forward the skipped minutes never come; when they go back the repeated ones come twice.

## What is selected

1. A manual override, when there is one (`POST /api/v1/automation/override`, optionally for `minutes`; `POST /api/v1/automation/release` ends it). Administrators, technicians and operators may do it.
2. Otherwise the fallback source, when the source that the schedule wants has been below `threshold_dbfs` for `after_ms`. It ends after `recover_after_ms` above it. The profile does not change. A source with no report is neither silent nor recovered.
3. Otherwise the entry that holds now, or the default.

## History

`GET /api/v1/automation/history?after=N` gives the last 500 events: changes of the selection, overrides set, released and expired, silence fallback and recovery, and saved schedules, with who did it when a person did.

## Silence switch

`silence.enabled` is off as it comes. Switched on, it moves to `fallback_source` as described above. It selects and does nothing else.

## Emission log

`GET /api/v1/emission` gives one entry for each period with the same source, profile and reason: when it began and ended, the names, why (`default`, `schedule`, `silence`, `manual`), who chose it by hand, and whether it is simulated. The last 5000 periods are kept in `emission.json` of the data folder, apart from the hours of the history. A period that was going on when the server stopped is marked `interrupted`; its end is the last time it was written, at most five minutes before after a power cut. Without the automation nothing new is recorded and `available` is false. The encrypted backup of the API does not carry this file.

The same answer carries `silences`: what the nodes report as silence, with its start and end. A silence, of a real node or of a simulated one, comes from the alarm `level_silence` (the code of the catalogue), `silence` or `both_silent` of a node (a silent primary source with its backup playing is not one) or from the silence mark of the chain meters. What a simulated node says is marked as simulated. A node that goes quiet leaves it `interrupted`. On by default; `GET` and `PUT /api/v1/emission/settings` (`silence_log`, administrator or technician) switch it, and it is kept across restarts. Tried with simulated nodes only.

## Keeping it

With a data folder the schedule, the override and the history are kept in `automation.json` and come back after a restart. The encrypted backup of the server carries what is in this file, also while automation is off, and a restore puts it back (`docs/ACCOUNTS.md`).

## Simulation

In each ten minutes every source but the fallback one is silent from second 120 to second 150.
