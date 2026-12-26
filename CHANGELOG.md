# Changelog

## [Unreleased]

- Sending firmware to a node verifies the connection with the certificate of that node: `send` also takes `certificate` (PEM), which must have the given SHA-256, and no connection is made without verification. The image is checked to be bytes before its length is used.

- An administrator can send signed firmware to a node through its web panel (`/api/v1/node-firmware`, [NODE_FIRMWARE.md](docs/NODE_FIRMWARE.md)): the image is verified on the server, the certificate of the node is compared before anything is sent, and its address and password are not kept. Off from the factory; tried with a stand-in for the panel only, not with a board.
- The maintenance helper can list and upgrade the Debian packages of the machine for Studio (`/api/v1/update/system`): a check, then an upgrade of exactly the list that was seen, never a new release of the distribution and never a restart. Off from the factory (`NEXUSWAVE_MAINT_SYSTEM`); tried with a stand-in for apt only.
- Shared project tool: `ctest` runs with `--no-tests=error`, and the changelog is no longer merged with `merge=union`.
- `deploy/update.py` refuses a download folder that is a link, belongs to another user or that others may write in; `--allow-shared-work` (off by default) takes it anyway.
- Emission log: an emergency warning or its test that an RDS node holds by itself (alarm `rds_emergency_warning`) is written among the `warnings` of `GET /api/v1/emission`, with the node as its author, and ends when the node clears the alarm. Tried with simulated messages only.

## [0.0.9] - Network and node alarms, notices by email and Telegram, and signed installer

- The archive of the installer is signed like the packages, and `deploy/update.py`, which runs it as root, stops when the signature is missing or does not hold. The only unsigned one it takes is that of the release 0.0.8, known by its SHA-256. `tools/release_sign.mjs` signs it with the package.
- The maintenance helper can take its own new version after an update of the server, so that it does not stay old until the installer runs: `NEXUSWAVE_MAINT_SELF_UPDATE=1` in `maintenance.env`, off from the factory. The new file must start when tried, and the one before is kept. Not tried on a board.
- Updating keeps what the published release 0.0.8 had saved: a test starts this server on a data folder written by that release (accounts, alarms, schedule, power timetable, switches, silences) and restores its backup. Made-up values; not an upgrade of a board.
- An emergency warning that an RDS node holds by itself (started on its panel or by another program, alarm `rds_emergency_warning`) is no longer ended by the server: the live texts of the node wait, and settings sent by hand that say nothing about the warning are answered `warning_on`. A node not heard for 3 minutes holds nothing. Tried with simulated messages only.
- The alarm `rds_emergency_warning` of a node, critical while the warning is on, no longer holds the power of its transmitter at 0 W as a fault does.
- One silent network path raises one warning: the server does not add `network_path_down` for a path its node already reports with `audio_path_a_down` or `audio_path_b_down`.
- The alarms `rds_emergency_warning`, `audio_stream_lost`, `audio_path_a_down` and `audio_path_b_down` of the nodes have a title, an action and their message in the eight languages: `GET /api/v1/alarms?lang=es` (or `en`, `de`, `fr`, `it`, `ja`, `zh`, `pt`) answers them.
- A screen that does not ask for a language can get the messages in the one of the station: `GET` and `PUT /api/v1/alarm-settings` (administrator or technician). None from the factory: the messages are as the nodes wrote them. It is kept and goes in the backup.
- An alarm of simulated readings ends with `[simulated]` however its node wrote it (`Simulated:` in front, or only its telemetry or capabilities saying it), and its silence is logged as simulated.
- The names of days and months of the live RDS, and the decimal mark of the frequency, can be in any of 26 station languages, the main European ones included; Polish L with a stroke is written as L instead of being left out.
- The message of the alarm `network_path_down` of simulated readings ends with `[simulated]`, the same mark the monitoring service writes, so every screen says it in its own language.
- The network readings of the nodes (`sync_error_us`, the two paths, their missed packets and their difference) are answered at `GET /api/v1/network`, and one path down raises the alarm `network_path_down`; the warning has its switch ([NETWORK_AND_NOTICES.md](docs/NETWORK_AND_NOTICES.md)). Not tried with two real networks.
- Scheduled reports can be sent by e-mail and Telegram through two channels of the server, both off from the factory and set up by an administrator; the password and the bot token are sealed, never answered back and never logged. Tried against local stand-ins only, not against a real mail server or Telegram.

## [0.0.8] - Sign-in and level data for the new Studio

- The simulated input levels move around -18 dBFS, a realistic programme level, instead of close to full scale.

## [0.0.7] - Pairing by QR, discovery, traffic messages and emergency warnings

- A server switch lets operators start an emergency alarm or test too (changed by an administrator, off at the factory), with the same confirmation and record. Not checked against receivers.
- Traffic messages (TMC) and emergency warnings (EWS) of RDS, both off from the factory, each with its switch. The keys are checked before they are sent; an alarm or a test needs an administrator or a technician and a confirmation, is written to the emission log, holds the live texts and ends after 30 minutes unless `ews_max_min` says otherwise ([RDS_ALERTS.md](docs/RDS_ALERTS.md)). Tried with a simulated node only; not checked against any receiver.
- Emission log: the silence a real node reports with the alarm of the catalogue, `level_silence`, is now recorded too; before only `silence`, `both_silent` and the chain meters were. Recording is on from the factory, with its switch. Not tried with a real node.
- Pairing a phone by QR: an administrator makes a code of one use and five minutes; the app reads from it the address and the fingerprint of the certificate, and the person still signs in. Off from the factory.
- Discovery on the local network: while its switch is on, the server answers the apps that look for it (UDP 18545, local addresses only). Off from the factory.
- Both switches are changed by an administrator, kept in the data folder and included in the encrypted backup. New routes: `/api/v1/pairing-settings`, `/api/v1/pairing/code` and `/api/v1/pairing/{code}` ([PAIRING.md](docs/PAIRING.md)).

## [0.0.6] - Live RDS, power timetable, broadcast log and monitoring web option

- A power above the maximum the transmitter node reports is limited to it, in the timetable and in a setpoint by hand; the status and the answer of the order carry `limited` (`requested_w`, `max_w`).
- The power timetable resumes by itself when a node goes silent: a fault, an open interlock, mute or a critical alarm of a node hold it only while its last report is fresh (3 minutes), without waiting for a good report. The interlock protection stays at the node.
- RDS settings with the timetable of the node, free groups, open data applications and the "now playing" and UECP inputs are passed on as written, by the order `rds.apply` and by the live texts; documented in `docs/RDS_LIVE.md` with the warning that those inputs have no password. Tried with a simulated node only.
- `deploy/update.py --monitoring-web` turns on the web page of NEXUSWAVE-MONITORING over HTTPS on port 18195, with a certificate of its own handed to the service by systemd; `--no-monitoring-web` turns it off. Off unless asked for, and it needs the monitoring service installed. Rehearsed in a container, not on the board.
- What the node of a transmitter reported (`GET /api/v1/nodes/{node_id}/power-schedule`) also gives its frequency (`frequency_mhz`) and whether it takes power orders (`power_control`, null until the node has sent its capabilities). Tried with simulated nodes only.
- Power of a transmitter: a fault, an open interlock or mute (of the node or chosen by the operator) come before the timetable and hold it at 0 W. With `send` (off by default) the level goes to the node as `transmitter.power.set`, and `POST /api/v1/nodes/{node_id}/power` sends one by hand. The node's own maximum wins, and no order switches RF on. Level changes carry their reason and are kept across restarts. Tried with a simulated node only.
- The server takes `transmitter.status` of a node and keeps it in the history (kind `transmitter`).
- The encrypted backup carries the power timetables and the RDS programmes of the nodes.
- Emission log: the silences the nodes report, with their start and end; simulated nodes are marked. On by default, switched with `PUT /api/v1/emission/settings`.
- README (eight languages): the sections on what the repository does today and the number of automated tests are up to date.
- CI: a push starts the workflows only on `main`, so a pull request is no longer checked twice.
- Reading of RDS sources hardened: the connection goes to the address that was checked, the element named in an XML source is searched as plain text, and a file path is checked to stay inside the configured folder.
- Power timetable of a transmitter (`docs/POWER_SCHEDULE.md`), in simulation: slots by hour, weekday and date, a ramp, a choice by hand until a moment and a configured maximum. Off until turned on; no order goes to a node and RF is never switched on.
- Live texts of the RDS of a node (`docs/RDS_LIVE.md`): names (PS) and RadioTexts in turn with the time, the day and the frequency, data from MQTT, an HTTP address, the metadata of a stream, a file or a webhook, a weekly timetable with exceptions by date, messages by the clock and a preview of any moment. Every part can be switched off; off for every node until turned on. It never switches RF on, and no source changes TA, TP or PTY.
### Added

- The hours the history of readings is kept can be changed while the server runs (`GET` and `PUT /api/v1/history-settings`, administrator or technician), up to what the disk and the memory allow and never over 720. It starts at 24 hours, the choice survives a restart, and a shorter time deletes the older readings.
- Emission log (`GET /api/v1/emission`): each period with the same source, profile and reason, with its start, end, who chose it and the simulated mark, kept in the data folder. It records the selection of the audio automation, so today it only fills with the simulation. The silence switch to the reserve source stays off until it is switched on, and nothing here switches RF on.

### Fixed

- The updater, before turning the web page of the monitoring service on, tries its port only on the address the page will listen on, not on every address of the machine.

## [0.0.5] - Reading history of the nodes and the chain

### Added

- Level meters of the chain: a node may report peak and RMS of its input, silence, clipped samples and deviation, pilot and RDS of the composite, and say that its values are simulated. `GET /api/v1/chain?detail=meters` gives them; without the query the answer has the same fields as before, and it is marked as simulated when any node says so. The history marks those readings as simulated, the screen service lets the query through, and the simulation of the server has meters too.
- History of the readings of the nodes: telemetry and chain status are kept by node and metric with the lowest, mean and highest value of each step, and read with `GET /api/v1/history` and `/api/v1/history/{node_id}`; simulated readings keep their mark. On by default for 24 hours in steps of 10 seconds (`NEXUSWAVE_HISTORY_HOURS`, `_STEP_S`, `_MAX_POINTS`), kept in the data folder. Tried with made-up readings and the simulated chain; not with a node on a board.
- README (eight languages): the history of the readings of the nodes and the number of automated tests.

## [0.0.4] - Monitoring service, backups and firewall in the installer

### Added

- `deploy/update.py --screen-http`: plain HTTP for NEXUSWAVE-HMI-LOCAL, which does not speak HTTPS. Off unless asked for; port 18544, local network addresses only, only the routes the screen uses, requests of web pages refused; a read token is made if there is none, and it travels in clear. `--no-screen-http` removes it. Rehearsed in a container, not with a screen.
- `deploy/update.py`: one command that installs NEXUSWAVE, or updates what is installed, with the latest published releases, checks the services, ports, HTTPS and Studio afterwards, and goes back with `--rollback`. A new rehearsal (arm64 container, not the board) installs from a clean machine and updates an older installation with it.

- Installer: `--monitoring` runs NEXUSWAVE-MONITORING as a service (`nexuswave-monitoring.service`) with the ingest and read tokens only, with upgrade and `--rollback monitoring`; the signing tools take its package.
- Installer: a daily backup of the settings and data (`nexuswave-backup.timer`, newest 14 kept, root only, not encrypted), and `backup.sh` to verify and restore it; a restore keeps what was there.
- New `system.sh`: a firewall for the HTTPS port of NEXUSWAVE that never touches SSH or other ports, and Debian's automatic updates without restarts. Both are off until asked for.
- New check in GitHub Actions (arm64 container, not the board): monitoring service, backup and restore, firewall seen from a second machine and automatic updates.
- New check in GitHub Actions (arm64 container, not the board): an installation of the latest published release with accounts and a schedule is upgraded to this code, taken back and restored from a backup.
- CodeQL workflow: newer pinned version of the CodeQL action.
- Deployment guide: the example access list of the broker is now run against a real broker by NEXUSWAVE-TEST; it says how the RDS node signs in.
- README (eight languages): the quick facts give the number of automated tests. The list of repositories includes NEXUSWAVE-IOS.
- The limit of requests per client address is now on by default, at 300 a minute. `NEXUSWAVE_RATE_LIMIT_PER_MINUTE` changes it and `0` switches it off; an installation that never set it gets the limit when it is updated. The contract copy was refreshed from NEXUSWAVE-API.
- The order `restart` of a node is refused to an operator account (`403 forbidden`): only an administrator or a technician restarts equipment. An operator still identifies nodes and starts and stops a transmitter.
### Security

- **Changes behaviour:** an unencrypted `mqtt://` or `ws://` link to another computer now stops the start unless `NEXUSWAVE_MQTT_ALLOW_PLAINTEXT=1`.
- MQTT: user, password (`NEXUSWAVE_MQTT_PASSWORD` or the file `NEXUSWAVE_MQTT_PASSWORD_FILE`) and authority of the broker (`NEXUSWAVE_MQTT_CA_FILE`), with the certificate of an `mqtts://` or `wss://` broker always checked. A wrong setting stops the start without repeating any secret. The installer writes these settings, empty, on a first installation. Tested against a stand-in broker only.


- README in eight languages (generated from NEXUSWAVE-DOCS): the RDS settings that travel from the server to the RDS node.

- `POST /api/v1/nodes/{node_id}/rds`: the RDS settings of a station are sent to an RDS node over MQTT as the order `rds.apply`, with the states, roles and audit of the other orders; the node checks every rule. The contract copy was refreshed from NEXUSWAVE-API. Tried with doubles only, not with a real node.

### Changed

- Project manifest: `evidence` is now `simulator`, from `tests/automation.test.ts` (the simulated automation). The maturity does not change; nothing has run on hardware.
- The project manifest and the texts of the README files (eight languages) describe what the repository does today in place of calling it a skeleton.
- README screenshot of the server answers taken again from the running server.

## [0.0.3] - Accounts, alarms, orders, chains and hardening

- Installer (`deploy/install.sh`): it changes something only with `--apply`; every package needs its signature (`.tgz.sig.json`) checked with the key of the machine, so unsigned packages, the releases 0.0.2 among them, are refused; the `current` link is renamed over the old one; a change that does not answer puts the previous version back; `--rollback server|studio` returns to the version that ran before. Tried on a throwaway x86_64 machine of GitHub Actions, not on a compute module.

- The encrypted backup and its restore now include the schedule, override and history of the audio automation, also while automation is off. A backup made before this leaves the automation as it is; automation data that does not follow the rules makes the whole restore refused.

- A stop or restart of the server waits for the writes under way, the audit log included, before the process ends; a last entry could be lost.

- Audio automation under `/api/v1/automation`, on simulated levels only (`NEXUSWAVE_SIMULATE_AUTOMATION=1`, off by default): timed changes of source and profile with weekly and dated entries in a chosen time zone, silence fallback, manual override with an optional duration and a history, kept in the data folder. It only selects: no order goes to a node and RF is never switched on. The contract copy was refreshed from NEXUSWAVE-API. Nothing of this has been tried with equipment (`docs/AUTOMATION.md`).

- Main and backup chain: the five routes under `/api/v1/redundancy` (state, events, manual override, release, unlock) with the switch rules of NEXUSWAVE-CORE, on a simulated chain only (`NEXUSWAVE_SIMULATE_CHAIN=1`; without it the list is empty). An order only selects a leg and never switches RF on. Automatic return is off unless the file of `NEXUSWAVE_REDUNDANCY_CONFIG` sets it (`docs/REDUNDANCY.md`). The contract copy was refreshed from NEXUSWAVE-API. Nothing of this has been tried with equipment.
- A test starts the server, calls every operation of the contract and compares each status and body with it, the roles of each account and the limits included (`tests/conformance.test.ts`). The copy of the contract was updated.
- A limit of requests per client address, off unless `NEXUSWAVE_RATE_LIMIT_PER_MINUTE` is set: `429` `rate_limited` with `Retry-After`; `/healthz` is never counted.
- Alarms: the server keeps the `node.alarm.event` messages (active list and history, in the data folder), answers `GET /api/v1/alarms` and takes acknowledgements (`POST /api/v1/alarms/acknowledge`). A message of that kind with a payload that is not an alarm is now refused.
- Orders to nodes (`POST /api/v1/nodes/{node_id}/commands`, `GET /api/v1/commands`) over MQTT with ACK, NACK, done, failed and time limits (`NEXUSWAVE_COMMAND_ACK_MS`); switching RF on needs a confirmation. `docs/ALARMS_AND_COMMANDS.md`. Tried with doubles only, not with a real node.
- Documentation of architecture, security and tests, a table of every setting of the server, and a correction: the node list survives a restart when there is a data folder. A test keeps the documented settings in step with the code.

### Security

- Wrong administration credentials are counted in one table with the settings of `NEXUSWAVE_AUTH_MAX_FAILURES` and `NEXUSWAVE_AUTH_WINDOW_MS`: sign in, accounts, system, alarm, order and chain routes used the built in values and each counted apart.
- An open event socket is closed when its login stops being valid (sign out, removed account, changed password, expiry, restore), and listening does not keep a session alive (`NEXUSWAVE_EVENTS_RECHECK`, on).
- One account holds at most `NEXUSWAVE_SESSIONS_PER_ACCOUNT` sessions (16), so that signing in over and over no longer ends the sessions of others; expired sessions are dropped first.
- Security headers on every answer of the API (`NEXUSWAVE_SECURITY_HEADERS`, on).
- While reading is open on loopback, a `Host` that names another site is refused with `421` (`NEXUSWAVE_HOST_CHECK`, on).
- Seeded tests feed random and damaged input to the parsers and to every route.

- The HTTPS front checks that a requested file is below the folder of Studio before it looks at it; the release signing tool no longer builds a regular expression from its arguments, and the test of the front verifies its throwaway certificate (code scanning alerts).

### Changed

- README in eight languages brought up to date with what is on `main`, generated from NEXUSWAVE-DOCS. The server picture is taken again from the running server.
- The installer refuses, for `--https-port` and `--api-port`, the ports of other software of the same machine (HYDRA-UMC, A.R.M.O.R., SYNWAVE, broker), also while that software is stopped.


- Health, logs and diagnostics for administrators and technicians (`GET /api/v1/system`, `/system/logs`, `/system/diagnostics`): the diagnostics file holds no tokens, passwords, account names or network addresses. Restart of the service (`POST /api/v1/system/restart`), off unless `NEXUSWAVE_RESTART=1`, only for an administrator, with confirmation and audited. The contract copy was refreshed from NEXUSWAVE-API, whose matching change is needed. Nothing of this has been run on a real machine.
- README (eight languages): say what the server keeps, the accounts, roles, optional second factor, audit log, encrypted backup, read token and the updates that are off by default, and that none of it has been run on a real machine.
- The default port of the server is now 18190 (it was 18090, which another program of the same machine uses). A server set up with `NEXUSWAVE_PORT` is not affected; clients that write the port have to follow.
- HTTPS front for an installation (`dist/web.mjs`, `nexuswave-web.service`, port 18543): serves Studio and passes the API and the event socket to the server. With `NEXUSWAVE_TRUSTED_PROXY` (off by default) the server takes the address of the client from that front, so the limit of failed attempts and the audit log see each client. `docs/DEPLOY.md`.
- The installer checks the machine before changing anything, `--plan` shows every check, command, setting and unit, and it makes a self-signed certificate, and an administrator token (never printed); an installation requires signing in to read, and `--node` names another Node.js; the server unit has a data folder (`/var/lib/nexuswave`). A workflow tries it on a throwaway Linux machine; it has not been run on real arm64 hardware.
- The release build also makes `nexuswave-deploy-<version>.tgz` (the installer), and `tools/release_sign.mjs` checks and signs a built package on the computer of the maintainer.
- Accounts, kept in the data folder (`NEXUSWAVE_DATA_DIR`, `docs/ACCOUNTS.md`): the roles administrator, technician, operator and observer, sessions, an optional second factor (TOTP, off by default), and `NEXUSWAVE_REQUIRE_LOGIN` to ask for an account on the reads (off by default). Passwords are kept as scrypt hashes and the second factor secrets encrypted. The update routes take an administrator account as well as the administrator token.
- Persistent audit log of sign-ins and administration actions (`GET /api/v1/audit`).
- Encrypted backup and restore of the accounts and the node list.
- The node list survives a restart when there is a data folder. The contract copy was refreshed from NEXUSWAVE-API, whose matching change is needed. Nothing of this has been run on a real machine.
- Updates from GitHub releases and from an uploaded package, for the server and for Studio (`docs/UPDATES.md`). Off by default and only for the administrator (`NEXUSWAVE_ADMIN_TOKEN`); a package is installed only when it is signed with the key set on the machine, is newer than what runs and holds what it says; a version that is not well afterwards is replaced by the previous one, and going back by hand is possible. New: the maintenance helper (`dist/maintenance.mjs`), the installer and systemd units (`deploy/`), the signing tool (`tools/sign_package.mjs`) and a simulator (`NEXUSWAVE_UPDATE_SIMULATE=1`). The contract copy was refreshed from NEXUSWAVE-API, whose matching change is needed. It has not been run on a real machine.
- The simulated chain counts its RTP packets from the start of the server, not from 1970.

- Screenshots in the eight READMEs, taken from the running software (`docs/screenshots/`); the captions say where the data comes from. The `Screenshots` workflow of NEXUSWAVE-DOCS takes them again.

- The environment notes say how NEXUSWAVE-STUDIO and the clients of NEXUSWAVE-SDK send the read token.

- A chain status dated ahead of the server no longer stays for ever: one more than `NEXUSWAVE_CHAIN_MAX_SKEW_MS` (5000) ahead is refused, and one within that margin is kept with the time it arrived, so it expires like the others.
- Optional read login: with `NEXUSWAVE_READ_TOKEN` set, `/api/v1/info`, `/api/v1/nodes`, `/api/v1/chain` and the event socket need it as a bearer token (`401`, and `429` after too many wrong ones); `/healthz` stays open. Off by default. A server set to listen beyond loopback now accepts the read token instead of `NEXUSWAVE_ALLOW_OPEN_READ=1`. The contract copy was refreshed from NEXUSWAVE-API, whose matching change is needed.
- The message route limits failed tokens per client address: after `NEXUSWAVE_AUTH_MAX_FAILURES` (10) within `NEXUSWAVE_AUTH_WINDOW_MS` (60000) it answers `429` with `Retry-After` and `{"error":"too_many_attempts"}`; `0` switches the limit off. The contract copy was refreshed from NEXUSWAVE-API, whose matching change is needed.
- The token is checked before the body is read, so a client without it gets `401` (or `503`) whatever it sends.
- `NEXUSWAVE_PORT` refuses `0`, and `NEXUSWAVE_INGEST_TOKEN` refuses blanks and characters outside printable ASCII.
- The event socket no longer ends the server on an `Origin` that is not an address (such as `null`) or on a malformed or oversized frame; it takes frames of 1 KiB at most and `NEXUSWAVE_EVENTS_MAX_CLIENTS` (64) clients.
- A message over MQTT is bounded to 64 KiB, as over HTTP.
- A body the parser cannot decode (unknown charset or encoding) is answered `400` `rejected`, and no error answers with a stack trace.
- Recovery codes for the second factor: ten single-use codes answered when it is turned on, kept only as digests, accepted at sign in in place of the code under the same limit of attempts, renewable with the password (`POST /api/v1/me/2fa/recovery`) and written to the audit log.

## [0.0.2] - First release

- Manual build workflow (`.github/workflows/package-build.yml`): nexuswave-server-<version>.tgz (dist, package.json, package-lock.json, LICENSE), with `SHA256SUMS`, a build manifest and a build-provenance attestation. It signs and publishes nothing.

- Edge tests of the chain status (`tests/chain_edges.test.ts`): the level at zero dBFS and above it, the clock drift and the counters (largest safe integer, one more, fractions, not-a-number, wrong types), the PI and the PS at their lengths, the limiter flags, closed objects at every level, node ids of 63 and 64 characters, topics with a missing, extra or upper-case segment, a payload of exactly 4096 bytes and one more (counted in bytes), hostile bytes, a status of the same moment, an empty payload on a node never seen, the stale time to the millisecond, the sort order of the ids, and the registry at its online and node limits. No production code changed.

- `NEXUSWAVE_PORT` and `NEXUSWAVE_CHAIN_STALE_MS` accept plain decimal digits only. Before, the text went through `Number()`, so a blank value became port 0 (a random port) and `0x1F90` or `1e4` were read as numbers; they now fail at start with the usual message. Values that were plain digits are unaffected. Tests in `tests/config_numbers.test.ts`.

- Hardening tests (`tests/hardening.test.ts`): a node named like a property every object has (`constructor`, `tostring`) is an ordinary node and no prototype changes; `__proto__` is not a valid node id and a `__proto__` key in a message body is refused as an unknown key; the bearer token must match whole (scheme case, spacing, a character more or less); a chain status with an infinite number (`1e999`), a level above zero or an integer beyond the safe range is dropped. These guard behaviour that was already correct; no code changed.

- The message route answers a body over 64 KiB with `413` and `{"error":"payload_too_large"}` and a body that is not valid JSON with `400` and `{"error":"invalid_json"}`, as the contract now declares (error handler after the body parser); before, the parser answered with its own page. The contract copy in `docs/contract/` was refreshed from NEXUSWAVE-API (the `413` response and the `ErrorBody` schema) with its digest, and the route test now also exercises the `413`, so every declared status is seen. This copy needs the matching NEXUSWAVE-API change to be merged first. Not changed here: the CI workflow is a shared copy, so the `--verify` of the copy stays covered by the existing test that compares it with its recorded digest.

- The envelope check (`parseEnvelope`) now follows the envelope schema of the contract: a message with a key the schema does not list (`additionalProperties: false`) is refused, and the optional `destination` (node id), `correlation_id` (text), `expires_ms` (whole number, zero or more) and `result` (`ack`, `nack`, `done` or `failed`) are accepted when valid and refused when they have a wrong type or value. A message that follows the contract is unaffected. Still open, because they change the contract copy owned by NEXUSWAVE-API: declaring the 413 (body over 64 KiB) and the 400 for a body that is not JSON in the OpenAPI file, and giving them a typed error code.

- Limit tests (`tests/limits.test.ts`), deterministic and on loopback only: every read route answers 200 with JSON and the contract declares nothing else for it; an unknown path or a method a route does not have is 404; each error of the message route carries its typed code (`ingest_disabled`, `unauthorized`, `rejected`); a body over 64 KiB is 413 and one that is not JSON is 400, and neither registers a node; the registry limit (256 nodes) and the 30 s online boundary; each channel and the bounds of every envelope field (source of 63 and 64 characters, negative and fractional timestamps, wrong schema version, payload that is not an object); the bounds of every setting (port, token length, stale time, loopback host); the contract copy folder holds exactly the files its record lists. Known gaps, not changed here: the 413 and the 400 for a body that is not JSON are not declared in the OpenAPI contract and carry no typed code, and the envelope check ignores `additionalProperties: false` and the optional fields (`destination`, `correlation_id`, `expires_ms`, `result`) of the envelope schema.
- READMEs regenerated from the shared source: the description now also mentions the audio chain status that the server answers and reads from the nodes.
- `GET /api/v1/chain` is fed by what the nodes publish over MQTT when `NEXUSWAVE_SIMULATE_CHAIN` is not `1` and `NEXUSWAVE_MQTT_URL` is set (`ChainFeed` in `src/chain.ts`): the server subscribes to `nexuswave/+/chain` with QoS 1, keeps the last valid status of each node (payload checked against `ChainNode` of the contract, `node_id` equal to the one of the topic, an older status does not replace a newer one, an empty retained payload removes the node, at most 256 nodes) and leaves out a node older than `NEXUSWAVE_CHAIN_STALE_MS` (10000 by default). The answer has the same contract as the simulation and is never marked as simulated. Tried only with doubles of the MQTT client (`tests/chain_feed.test.ts`); no broker and no node was used.
- `GET /api/v1/chain` gives the status of the audio chain of each node (level, clock drift, RTP received, lost and reordered counters, peak limiter enabled and active, RDS PI and PS) as described in the contract. Without a source it answers with no nodes; with `NEXUSWAVE_SIMULATE_CHAIN=1` it answers with two simulated nodes whose values are a pure function of time and are marked `simulated`. The tests check every answer against the schemas of the contract copy. Nothing here was measured on real equipment.
- Route contract tests (`tests/routes.test.ts`): the routes the express app really registers must equal the table in `docs/ROUTES.md` and, when NEXUSWAVE-API is next to the repository, the paths and methods of its OpenAPI file; the statuses the message route answers (202, 400, 401, 503) must all be declared there. A route added, removed or renamed without updating the documentation or the contract fails the test.
- The OpenAPI contract is kept in `docs/contract/` with a digest in `SOURCE.json`, so the contract tests always run, also in CI, and no longer depend on NEXUSWAVE-API being next to the repository. `tools/sync_contracts.py` copies it from NEXUSWAVE-API (`--check` compares with it, `--verify` compares the copy with its recorded digest); a test fails when the copy was edited by hand.
- The project manifest states its level of evidence (`evidence`: `none`, nothing has been shown to work on a bench or in use) and whether the repository depends on hardware (`hardware_bound`: `false`).

### Changed

- The banner has the same composition as in the sister ecosystem: the emblem on the left, the name, the group and the technologies.
- The name and e-mail of the author are now in the file headers and in an author section of the README in the eight languages.
- The shared validator requires `evidence` and `hardware_bound` in the project manifest.
- The workflows use the newer pinned versions of the actions they call.

## [0.0.1]

- Repository skeleton: manifest, documentation in eight languages, shared checks and CI.
- API server: state, coordination of nodes and clients: first minimal structure with its tests.
