# Alarms and orders

## Alarms

The server keeps the alarms that arrive as `node.alarm.event` messages, over `POST /api/v1/messages` or over MQTT (`nexuswave/<sender>/node/alarm/event`). No other path feeds them. NEXUSWAVE-MONITORING is the usual sender.

Payload (`alarm` of NEXUSWAVE-CORE): `code`, `severity` (`info`, `warning`, `critical`), `active`, optional `message` (up to 256 characters) and optional `node_id`, the node the alarm is about when the sender is not that node. A payload that is not this is refused (`400 rejected` over HTTP, ignored over MQTT).

- An alarm is identified by node and code. Sending it again changes nothing; another severity is a new entry in the history and needs a new acknowledgement.
- `active: false` clears it.
- Acknowledging does not clear: the alarm stays active until its sender clears it.
- At most 1024 active alarms and 500 history entries. With a data folder they are written to `alarms.json` with the node list; the backup does not include them.

`GET /api/v1/alarms` answers `active` (worst first) and `history` (newest first).

## Language of the messages

`GET /api/v1/alarms?lang=es` (`en`, `es`, `de`, `fr`, `it`, `ja`, `zh` or `pt`) answers the message of each active alarm in that language when it is one of the sentences the server knows, with `title` and `action` of the codes it has words for (`rds_emergency_warning`, `audio_stream_lost`, `audio_path_a_down`, `audio_path_b_down`); the entries of the history of those codes get their `title` too. Any other message is answered as it was written. A screen that asks for no language gets the one of the station, set with `PUT /api/v1/alarm-settings` (`message_language`); none from the factory.

A message of simulated readings ends with `[simulated]`, also when the node wrote `Simulated:` in front or only its readings say it.

## What the server does about some alarms

- `rds_emergency_warning`: while it is active and the node was heard in the last 3 minutes, the live texts of that node wait and settings that do not say `ews_alarm` are answered `warning_on`. It does not stop the transmitter of the node, as a critical fault does.
- `audio_path_a_down`, `audio_path_b_down`: the server does not add its own `network_path_down` for that path.

## Orders to nodes

`POST /api/v1/nodes/{node_id}/commands` with `name`, and optionally `arguments`, `timeout_ms` (1000 to 600000, default 30000) and `confirm`. The only names this route takes are `identify`, `restart`, `transmitter.start` and `transmitter.stop`. The server never sends an order on its own, and `transmitter.start`, which switches RF on, is refused without `confirm: true`.

An administrator, a technician or an operator may give orders, except `restart`, which an operator may not (`403 forbidden`, written to the audit log). The administrator token counts as an administrator.

The order is published on `nexuswave/<node_id>/node/command` (QoS 1, not retained) as a `node.command` message whose `msg_id` and `request_id` are the same. The node answers on `nexuswave/<node_id>/node/command/result` with a `node.command.result` message, `correlation_id` = `request_id`, and `result`:

| result | status of the order |
|---|---|
| `ack` | `acknowledged`: accepted, the work goes on |
| `nack` | `rejected`, with the `reason` of the payload |
| `done` | `done` |
| `failed` | `failed`, with the `reason` |

With no `ack` or `nack` within `NEXUSWAVE_COMMAND_ACK_MS` (5000), or not finished by `expires_ms`, the status is `timed_out` (`no_answer` or `not_finished`). Later answers are ignored, as are answers of another node. A time out says that the server does not know what happened, not that the node did nothing.

Without a connected broker the answer is `503 no_broker`; with 64 orders waiting, `409 busy`. The last 200 orders are kept in memory only, and each request and acknowledgement is written to the audit log.

### RDS settings

`POST /api/v1/nodes/{node_id}/rds` with `settings`, and optionally `timeout_ms`, for an RDS node. `settings` is the text of the RDS editor of NEXUSWAVE-STUDIO: `key=value` lines that begin with `nexuswave-rds=1`, at most 8192 bytes of UTF-8, with no control character but the line ends. The server checks only that and sends the order `rds.apply` with `arguments.settings`; the order, its states, its time limits, the roles and the audit are those above. The node applies every rule of its own `docs/RDS.md`: it answers `nack` with the codes of the broken rules in `reason`, or `ack` and then `done` once the settings are kept, or `failed` with `not_saved`. The server does not keep the text.

Nothing of this has been tried with a real node or transmitter.
