# Traffic messages and emergency warnings

The RDS keys `tmc*` and `ews*` are those of `docs/TMC_EWS.md` of NEXUSWAVE-AUDIO-DSP; they travel inside the settings of the order `rds.apply`. **Nothing of this has been checked against a TMC or warning receiver**, and nothing here switches RF on.

## Switches

`GET /api/v1/rds-alerts` and `PUT` (administrator): `tmc`, `ews` and `operator_start` (operators may start an alarm or a test). All are off from the factory, are kept in `rds-alerts.json` of the data folder and go in the encrypted backup. While `tmc` is off, settings with `tmc=1` are refused (`tmc_disabled`); while `ews` is off, settings that turn warnings on, an alarm or a test are refused (`ews_disabled`). `ews_alarm=off` is always taken. The live texts leave out the keys of what is off. Switching off takes nothing off a node that already has it: end the warning, or send its settings again.

## An alarm or a test

1. `POST /api/v1/nodes/{node_id}/rds` with `ews=1` and `ews_alarm=alarm` (or `test`) and `confirm: true`. Only an administrator or a technician, and an operator while `operator_start` is on.
2. It is written to the emission log (`warnings` of `GET /api/v1/emission`): who, when, which node, its limit, and how it ended. The audit log records the order too.
3. It ends when somebody sends `ews_alarm=off` (`POST /api/v1/nodes/{node_id}/rds-warning/end` does it with the settings it was started with; any operator may), or by itself after `ews_max_min` minutes: 30 when the settings do not say, 1 to 1440, `0` for no limit. The server then sends the same settings with the alarm off; the RDS node counts the same limit by itself.

While it is on:

- new settings for that node have to say `ews_alarm`, so that nobody ends a warning by accident (`warning_on`);
- the live texts of that node wait, and are sent again when it ends;
- a restart of the server keeps it, with its limit.

A warning that a node holds by itself (started on its panel or by another program, alarm `rds_emergency_warning`) is written to the same log when the node raises the alarm: `by` is the id of the node, `max_s` is 0 and `answered` is false. It ends when the node clears the alarm (`ended_by` is the node), or when somebody sends settings with `ews_alarm` from here. It is not in the `active` list of `GET /api/v1/rds-alerts`, because the server holds no settings to end it with. A node that goes silent leaves its entry open until it is heard again.

The log records what the server sent, what a node says it holds and what the node refused. It does not know what is on air: `answered` says that the node acknowledged the order, and a node that restarts comes back with the alarm off.

## Ranges checked by the server

`tmc_ltn` 0 to 63 (not 0 with `tmc=1`), `tmc_sid` 0 to 63, `tmc_gap` 3, 5, 8 or 11, `tmc_repeat` 1 to 3, `tmc_scope` letters of `INRU`, `tmc_provider` up to 8 characters, up to 16 `tmc_message`; `ews_id` three hexadecimal digits, up to 8 `ews_message`, `ews_max_min` 0 to 1440. An alarm or a test without `ews=1` is refused. The other rules (the groups that TMC and EWS keep for themselves) are checked by the node.
