# Network readings and notices

## Network paths

A node that takes its audio from the network may report `sync_error_us`, `path_a_up`, `path_b_up`, `path_a_missed`,
`path_b_missed` and `path_differential_ms` in its `audio.mpx.status` (NEXUSWAVE-CORE, `docs/CONTRACTS.md`). The server
keeps the last ones of each node in memory and answers them at `GET /api/v1/network`; a node silent for 30 seconds is not
listed. A metric that is not there does not apply; it is not zero.

While a path brings nothing the server raises the alarm `network_path_down` (warning) for that node, and clears it when
the node reports both paths again. The warning is on from the factory and `PUT /api/v1/network` with `path_alarm`
switches it off.

## E-mail and Telegram

Both channels are off from the factory. An administrator sets them up (NEXUSWAVE-STUDIO, or `PUT /api/v1/notices`):

- `email`: `enabled`, `host`, `port`, `security` (`tls`, `starttls` or `none`), `user`, `password`, `from`, `to` (at
  most 10). `starttls` never goes on in clear. With `none` a user is only accepted for a mail server of this machine.
- `telegram`: `enabled`, `token` (of a bot) and `chats` (chat ids or `@channel`, at most 10).

The password and the token are stored sealed in the data folder, are never answered back (only `password_set` and
`token_set`), are not logged and are not part of the backup. When the mail server, port, security or user changes, the
password has to be written again.

NEXUSWAVE-MONITORING sends each scheduled report to `POST /api/v1/notices/report` with the ingest token; the server sends
it by the channels that are on and answers `off`, `sent` or why not (`unreachable`, `tls`, `auth`, `refused`, `timeout`)
for each one. At most 30 reports and tests are sent in an hour.
