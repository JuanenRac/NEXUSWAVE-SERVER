# Routes

| Method | Path | Who |
|---|---|---|
| GET | `/healthz` | anyone who reaches the server, always |
| GET | `/api/v1/info` | anyone who reaches the server; bearer `NEXUSWAVE_READ_TOKEN` when it is set |
| GET | `/api/v1/nodes` | anyone who reaches the server; bearer `NEXUSWAVE_READ_TOKEN` when it is set |
| GET | `/api/v1/chain` | anyone who reaches the server, bearer `NEXUSWAVE_READ_TOKEN` when it is set; simulated values with `NEXUSWAVE_SIMULATE_CHAIN=1`, otherwise the last status that each node published to `nexuswave/<node>/chain` over MQTT (an empty list without a broker) |
| GET | `/api/v1/history` | anyone who reaches the server; bearer `NEXUSWAVE_READ_TOKEN` when it is set: the series of readings the server keeps ([ENVIRONMENT.md](ENVIRONMENT.md#history-of-readings)) |
| GET | `/api/v1/history/{node_id}` | as above: the points of one node; `from_ms`, `to_ms` (the last hour when absent) and `max_points` (300) |
| GET | `/api/v1/history-settings` | as above: the hours the history is kept and the most that can be chosen |
| PUT | `/api/v1/history-settings` | administrator or technician: `retention_hours`, from 0 (off) to that most ([ENVIRONMENT.md](ENVIRONMENT.md#history-of-readings)) |
| GET | `/api/v1/emission` | anyone who reaches the server; bearer `NEXUSWAVE_READ_TOKEN` when it is set: the emission log ([AUTOMATION.md](AUTOMATION.md#emission-log)); `from_ms`, `to_ms`, `limit` (200) |
| GET | `/api/v1/emission/settings` | as the other reads: whether the silences the nodes report are recorded |
| PUT | `/api/v1/emission/settings` | administrator or technician: switch the recording of silences on or off |
| GET | `/api/v1/pairing-settings` | administrator or technician: the switches of pairing and discovery and the certificate fingerprint ([PAIRING.md](PAIRING.md)) |
| PUT | `/api/v1/pairing-settings` | administrator: `pairing` and `discovery`, one or both |
| POST | `/api/v1/pairing/code` | administrator: a code of one use and five minutes for the QR (`origin` optional); `404` while pairing is off |
| GET | `/api/v1/pairing/{code}` | no session: the address and the certificate fingerprint, once; 10 tries a minute |
| GET | `/api/v1/network` | anyone who reaches the server; bearer `NEXUSWAVE_READ_TOKEN` when it is set: the network readings of the nodes and the switch of the path warning ([NETWORK_AND_NOTICES.md](NETWORK_AND_NOTICES.md)) |
| PUT | `/api/v1/network` | administrator or technician: `path_alarm`, on or off |
| GET | `/api/v1/notices` | administrator: the e-mail and Telegram channels, without their secrets |
| PUT | `/api/v1/notices` | administrator: what changes of one or both channels |
| POST | `/api/v1/notices/test` | administrator: a test notice by one channel |
| POST | `/api/v1/notices/report` | bearer `NEXUSWAVE_INGEST_TOKEN`: a report to send by the channels that are on |
| POST | `/api/v1/messages` | bearer `NEXUSWAVE_INGEST_TOKEN`; after too many failed tokens an address gets `429` with `Retry-After` |
| GET | `/api/v1/update` | administrator or technician; installed versions, what is staged, the job and the history; `{"enabled":false}` while updating is off |
| POST | `/api/v1/update/check` | administrator or technician; downloads and verifies the newest GitHub release of `server` or `studio` and answers a plan; installs nothing |
| POST | `/api/v1/update/package` | administrator; the package as the body and its `.sig.json` in `x-nexuswave-signature` (base64); verifies and answers a plan |
| POST | `/api/v1/update/apply` | administrator; installs a plan, at most once every five minutes |
| POST | `/api/v1/update/rollback` | administrator; goes back to the version that ran before |
| GET | `/api/v1/update/system` | administrator or technician; the Debian packages: the last check or upgrade; `{"enabled":false}` while it is off |
| POST | `/api/v1/update/system/check` | administrator or technician; asks apt what an upgrade would change; installs nothing |
| POST | `/api/v1/update/system/upgrade` | administrator; `digest` of the list seen and `confirm: "system"`; installs exactly that list |
| GET | `/api/v1/node-firmware` | administrator or technician; the staged image, the send and its history; `{"enabled":false}` while it is off |
| POST | `/api/v1/node-firmware/image` | administrator; the image as the body and its `.sig.json` in `x-nexuswave-signature` (base64); verifies and keeps it |
| POST | `/api/v1/node-firmware/send` | administrator; `plan`, `node_id`, `confirm` (the node id), `host`, `fingerprint`, `certificate` (PEM), `password`; sends the image to that node |
| POST | `/api/v1/login` | anyone; `name`, `password` and, with a second factor, `code` (of the application, or a recovery code); answers a session token. Needs a data folder |
| POST | `/api/v1/logout` | a signed in account |
| GET | `/api/v1/me` | a signed in account: its name, role, whether the second factor is on and how many recovery codes are left |
| POST | `/api/v1/me/password` | a signed in account, with its current password |
| POST | `/api/v1/me/2fa` | a signed in account, with its password: a new secret for the second factor |
| POST | `/api/v1/me/2fa/confirm` | a signed in account: turns the second factor on with a code of that secret; answers `recovery_codes`, once |
| POST | `/api/v1/me/2fa/recovery` | a signed in account, with its password: new `recovery_codes`, once; the old ones stop working |
| POST | `/api/v1/me/2fa/disable` | a signed in account, with its password |
| GET | `/api/v1/users` | administrator: the accounts, without hashes or secrets |
| POST | `/api/v1/users` | administrator: a new account; the first one must be an administrator |
| PATCH | `/api/v1/users/{name}` | administrator: another role or password, or `reset_2fa` |
| DELETE | `/api/v1/users/{name}` | administrator; the last administrator stays |
| GET | `/api/v1/audit` | administrator or technician: who did what, newest first |
| POST | `/api/v1/backup` | administrator, with a passphrase: accounts, nodes and audio automation, encrypted |
| POST | `/api/v1/restore` | administrator: puts a backup in place and signs everybody out |
| GET | `/api/v1/system` | administrator or technician: version, uptime, machine figures and health |
| GET | `/api/v1/system/logs` | administrator or technician: the last lines of the server (`limit`, 1 to 1000) |
| GET | `/api/v1/system/diagnostics` | administrator or technician: a diagnostics file without secrets, account names or addresses |
| POST | `/api/v1/system/restart` | administrator, with `confirm` = `restart`; off unless `NEXUSWAVE_RESTART=1` |
| GET | `/api/v1/alarms` | anyone who reaches the server; bearer `NEXUSWAVE_READ_TOKEN` when it is set: active alarms and history ([ALARMS_AND_COMMANDS.md](ALARMS_AND_COMMANDS.md)) |
| POST | `/api/v1/alarms/acknowledge` | administrator, technician or operator |
| GET | `/api/v1/alarm-settings` | anyone who reaches the server; bearer `NEXUSWAVE_READ_TOKEN` when it is set: the language of the alarm messages for clients that ask for none |
| PUT | `/api/v1/alarm-settings` | administrator or technician: `message_language`, one of the eight or null |
| POST | `/api/v1/nodes/{node_id}/commands` | administrator, technician or operator: an order to a node over MQTT; `transmitter.start` needs `confirm` |
| GET | `/api/v1/commands` | administrator, technician or operator |
| POST | `/api/v1/nodes/{node_id}/rds` | administrator, technician or operator: the RDS settings of a station, sent to an RDS node over MQTT |
| GET | `/api/v1/rds-alerts` | as the other reads: the switches of traffic messages and emergency warnings and the warnings that are on ([RDS_ALERTS.md](RDS_ALERTS.md)) |
| PUT | `/api/v1/rds-alerts` | administrator: `tmc`, `ews` and `operator_start`, one or more; off from the factory |
| POST | `/api/v1/nodes/{node_id}/rds-warning/end` | administrator, technician or operator: end the alarm or test that is on |
| GET | `/api/v1/nodes/{node_id}/rds-live` | administrator, technician or operator: the live texts of the RDS of a node and what they are doing ([RDS_LIVE.md](RDS_LIVE.md)) |
| PUT | `/api/v1/nodes/{node_id}/rds-live` | administrator or technician: set them; off until `enabled` is true |
| POST | `/api/v1/nodes/{node_id}/rds-live/sources/{source_id}/value` | administrator, technician or operator: the value of a webhook source |
| POST | `/api/v1/rds-sources/test` | administrator or technician: read a source once, keeping and sending nothing |
| GET | `/api/v1/nodes/{node_id}/power-schedule` | as the other reads: the power timetable of a transmitter and the level it asks for ([POWER_SCHEDULE.md](POWER_SCHEDULE.md)) |
| PUT | `/api/v1/nodes/{node_id}/power-schedule` | administrator or technician: set it; off until `enabled` is true |
| POST | `/api/v1/nodes/{node_id}/power` | administrator or technician: one power setpoint to the node of a transmitter ([POWER_SCHEDULE.md](POWER_SCHEDULE.md)) |
| POST | `/api/v1/rds-live/preview` | administrator or technician: what a programme would send at another moment |
| GET | `/api/v1/redundancy` | anyone who reaches the server; bearer `NEXUSWAVE_READ_TOKEN` when it is set: the main and backup chains ([REDUNDANCY.md](REDUNDANCY.md)) |
| GET | `/api/v1/redundancy/{chain_id}/events` | as above: the switching events of one chain (`after`: only those with a higher `sequence`) |
| POST | `/api/v1/redundancy/{chain_id}/override` | administrator, technician or operator: select the `main` or `backup` leg by hand |
| POST | `/api/v1/redundancy/{chain_id}/release` | administrator, technician or operator: end the manual override |
| POST | `/api/v1/redundancy/{chain_id}/unlock` | administrator, technician or operator: clear the locks |
| WebSocket | `/api/v1/events` | same host, and the header `Authorization: Bearer NEXUSWAVE_READ_TOKEN` when it is set; sends the node list; at most `NEXUSWAVE_EVENTS_MAX_CLIENTS` clients, which only listen |
| GET | `/api/v1/automation` | anyone who reaches the server; bearer `NEXUSWAVE_READ_TOKEN` when it is set: the selected source and profile ([AUTOMATION.md](AUTOMATION.md)) |
| GET | `/api/v1/automation/schedule` | anyone who reaches the server; bearer `NEXUSWAVE_READ_TOKEN` when it is set |
| PUT | `/api/v1/automation/schedule` | admin or technician account, or the administrator token |
| GET | `/api/v1/automation/history` | anyone who reaches the server; bearer `NEXUSWAVE_READ_TOKEN` when it is set; `?after=` a sequence number |
| POST | `/api/v1/automation/override` | admin, technician or operator account, or the administrator token |
| POST | `/api/v1/automation/release` | admin, technician or operator account, or the administrator token |

Every route but `/healthz` answers `429` with `rate_limited` and `Retry-After` to an address that goes over `NEXUSWAVE_RATE_LIMIT_PER_MINUTE` requests in a minute. The limit is 300 by default and `0` switches it off. Keep it high enough for the screens that read every few seconds (one Studio tab asks about 90 times a minute); behind a proxy set `NEXUSWAVE_TRUSTED_PROXY`, or everybody shares one count. The event socket is bounded by its number of clients instead.

The contract of NEXUSWAVE-API says what each route answers and which roles may call it; `tests/conformance.test.ts` starts the server, calls every route and compares.

"Administrator" means a signed in account with that role, or the bearer `NEXUSWAVE_ADMIN_TOKEN`. When reading needs a login, a session token serves as well as the read token. See [ACCOUNTS.md](ACCOUNTS.md).
