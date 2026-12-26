# Environment

See `.env.example`. A wrong value stops the server at start.

| Setting | Default | Where it is explained |
|---|---|---|
| `NEXUSWAVE_HOST`, `NEXUSWAVE_PORT` | `127.0.0.1`, `18190` | below |
| `NEXUSWAVE_ALLOW_OPEN_READ` | off | below |
| `NEXUSWAVE_INGEST_TOKEN` | empty: no HTTP messages | [ROUTES.md](ROUTES.md) |
| `NEXUSWAVE_READ_TOKEN` | empty | below |
| `NEXUSWAVE_ADMIN_TOKEN` | empty | [ACCOUNTS.md](ACCOUNTS.md), [UPDATES.md](UPDATES.md) |
| `NEXUSWAVE_DATA_DIR` | empty | [ACCOUNTS.md](ACCOUNTS.md) |
| `NEXUSWAVE_REQUIRE_LOGIN` | off | [ACCOUNTS.md](ACCOUNTS.md) |
| `NEXUSWAVE_SAVE_INTERVAL_MS` | 30000 | [ACCOUNTS.md](ACCOUNTS.md) |
| `NEXUSWAVE_SESSION_IDLE_MINUTES`, `NEXUSWAVE_SESSION_MAX_MINUTES` | 30, 720 | [ACCOUNTS.md](ACCOUNTS.md) |
| `NEXUSWAVE_AUDIT_MAX_BYTES` | 5000000 | the audit log is rotated at this size, one old file is kept |
| `NEXUSWAVE_AUTH_MAX_FAILURES`, `NEXUSWAVE_AUTH_WINDOW_MS` | 10, 60000 | below |
| `NEXUSWAVE_RATE_LIMIT_PER_MINUTE` | 300 (`0`: no limit) | [ROUTES.md](ROUTES.md) |
| `NEXUSWAVE_EVENTS_MAX_CLIENTS` | 64 | [ROUTES.md](ROUTES.md) |
| `NEXUSWAVE_TRUSTED_PROXY` | empty | below |
| `NEXUSWAVE_MQTT_URL` | empty: no MQTT | below, [INTEGRATION.md](INTEGRATION.md) |
| `NEXUSWAVE_MQTT_USERNAME` | empty | below |
| `NEXUSWAVE_MQTT_PASSWORD`, `NEXUSWAVE_MQTT_PASSWORD_FILE` | empty | below |
| `NEXUSWAVE_MQTT_CA_FILE` | empty: the authorities of Node.js | below |
| `NEXUSWAVE_MQTT_ALLOW_PLAINTEXT` | off | below |
| `NEXUSWAVE_SIMULATE_CHAIN` | off | [INTEGRATION.md](INTEGRATION.md) |
| `NEXUSWAVE_CHAIN_STALE_MS`, `NEXUSWAVE_CHAIN_MAX_SKEW_MS` | 10000, 5000 | [INTEGRATION.md](INTEGRATION.md) |
| `NEXUSWAVE_REDUNDANCY_CONFIG` | empty: the default switch settings | [REDUNDANCY.md](REDUNDANCY.md) |
| `NEXUSWAVE_SIMULATE_AUTOMATION` | off | [AUTOMATION.md](AUTOMATION.md) |
| `NEXUSWAVE_COMMAND_ACK_MS` | 5000 | [ALARMS_AND_COMMANDS.md](ALARMS_AND_COMMANDS.md) |
| `NEXUSWAVE_RDS_SOURCE_DIR` | empty: no file sources | [RDS_LIVE.md](RDS_LIVE.md) |
| `NEXUSWAVE_RDS_ALLOWED_HOSTS` | empty | [RDS_LIVE.md](RDS_LIVE.md) |
| `NEXUSWAVE_UPDATE`, `NEXUSWAVE_UPDATE_SIMULATE`, `NEXUSWAVE_MAINT_SOCKET` | off, off, `/run/nexuswave-maintenance/helper.sock` | [UPDATES.md](UPDATES.md) |
| `NEXUSWAVE_NODE_FIRMWARE`, `NEXUSWAVE_NODE_FIRMWARE_PUBLIC_KEY`, `NEXUSWAVE_NODE_FIRMWARE_SIMULATE` | off, empty, off | [NODE_FIRMWARE.md](NODE_FIRMWARE.md) |
| `NEXUSWAVE_RESTART` | off | below |
| `NEXUSWAVE_SESSIONS_PER_ACCOUNT` | 16 | below |
| `NEXUSWAVE_HISTORY_HOURS`, `NEXUSWAVE_HISTORY_STEP_S`, `NEXUSWAVE_HISTORY_MAX_POINTS` | 24, 10, 1000000 | below |
| `NEXUSWAVE_PAIRING`, `NEXUSWAVE_DISCOVERY` | off, off | [PAIRING.md](PAIRING.md) |
| `NEXUSWAVE_DISCOVERY_PORT`, `NEXUSWAVE_PUBLIC_PORT`, `NEXUSWAVE_CERT_FILE` | 18545, 18543, from the service manager | [PAIRING.md](PAIRING.md) |
| `NEXUSWAVE_SECURITY_HEADERS`, `NEXUSWAVE_HOST_CHECK`, `NEXUSWAVE_EVENTS_RECHECK` | on | below |

The settings of the update helper are in [UPDATES.md](UPDATES.md) and those of the HTTPS front below.

The server listens on loopback unless told otherwise, and then needs `NEXUSWAVE_READ_TOKEN` or, to leave reading open to anyone who reaches it, `NEXUSWAVE_ALLOW_OPEN_READ=1`.

## Read login

It is off by default. With `NEXUSWAVE_READ_TOKEN` set (24 characters or more, different from the ingest token), `/api/v1/info`, `/api/v1/nodes`, `/api/v1/chain` and the WebSocket need `Authorization: Bearer <token>`; `/healthz` stays open. A wrong token counts towards the same limit as below, in a count of its own; a request without the header is refused and not counted. NEXUSWAVE-STUDIO asks the person for the token and sends it on its reads, and the clients of NEXUSWAVE-SDK take it as an argument (their TypeScript event socket needs Node.js for it, because a browser cannot add a header to a WebSocket). The token travels in clear over HTTP.

## MQTT broker

`NEXUSWAVE_MQTT_URL` starts with `mqtt`, `mqtts`, `ws` or `wss`. With `mqtts` or `wss` the link is encrypted and the certificate of the broker is always checked; an option in the address cannot switch the check off. `NEXUSWAVE_MQTT_CA_FILE` names the PEM certificate of your own authority, which is then the only one trusted.

A link that is not encrypted may only reach a broker on the same computer (`localhost`, `127.0.0.1`, `::1`). To another computer the server does not start unless `NEXUSWAVE_MQTT_ALLOW_PLAINTEXT=1`.

The user is `NEXUSWAVE_MQTT_USERNAME`. Its password is `NEXUSWAVE_MQTT_PASSWORD` or, to keep it out of the environment, the single line of the file named by `NEXUSWAVE_MQTT_PASSWORD_FILE`; setting both, or a password without a user, stops the start. The password is not printed, logged or put in the diagnostics file. Client certificates are not supported.

## Data and accounts

The data folder, the accounts, the second factor, the audit log and backup are in [ACCOUNTS.md](ACCOUNTS.md).

## History of readings

The server keeps what the nodes measured: their telemetry (`nexuswave/<node>/audio/mpx|source|processing/status` over MQTT, or `POST /api/v1/messages`) and their chain status. `GET /api/v1/history` lists the series and `GET /api/v1/history/{node_id}` gives the points, each with the lowest, mean and highest reading of its time; simulated readings keep their mark. The times are those of the server, and a retained message is not taken.

`NEXUSWAVE_HISTORY_HOURS` is how long a point is kept until a person chooses otherwise (24, up to 720; `0` switches the history off) and `NEXUSWAVE_HISTORY_STEP_S` what one point covers (10 seconds). `NEXUSWAVE_HISTORY_MAX_POINTS` bounds the memory: at most 256 series, and over that many points the oldest of the longest series go first. With a data folder the points are appended to `history.jsonl` there every `NEXUSWAVE_SAVE_INTERVAL_MS`; a power cut loses at most what had not been written. Without a data folder a restart empties it. The backup of the installation takes the file; the encrypted backup of the API does not. With `NEXUSWAVE_SIMULATE_CHAIN=1` the history is made of the simulated chain, marked as such.

An administrator or a technician changes the hours while the server runs, from Studio or with `PUT /api/v1/history-settings`. The choice is kept in `history-settings.json` of the data folder and replaces the setting. The most that can be chosen is the lowest of 720 hours, what fits in `NEXUSWAVE_HISTORY_MAX_POINTS`, and what half of the free space of the data folder holds (a point is counted as 100 bytes, three times for the growth and the rewrite of the file, with at least 16 series). The limit is looked at when the choice is made: it does not watch the disk afterwards. A shorter time deletes the older readings, also from the file.

## Updates

Off by default; see [UPDATES.md](UPDATES.md).

## Health, logs and restart

For an administrator or technician account, or the administrator token ([ROUTES.md](ROUTES.md)): `/api/v1/system` says the version, uptime, load, memory, the disk of the data folder, the temperature where the system tells it, and the state of the data folder, MQTT and updates. `/api/v1/system/logs` gives the last 1000 lines the server printed since it started, kept in memory. `/api/v1/system/diagnostics` is a file for whoever helps, without tokens, passwords, account names or network addresses; it holds the node ids, so read it before handing it over.

`NEXUSWAVE_RESTART=1` lets an administrator restart the server (off by default). The server saves the node list and ends with code 75: set it only where a service manager starts it again (the unit of an installation has `Restart=on-failure`; a container needs a restart policy). Sessions end with a restart.

## HTTPS front

Used by an installation ([DEPLOY.md](DEPLOY.md)); `dist/web.mjs` serves Studio and passes `/api` and `/healthz` to the server.

| Setting | Default | Meaning |
|---|---|---|
| `NEXUSWAVE_WEB_HOST` | `127.0.0.1` | the address it listens on |
| `NEXUSWAVE_WEB_PORT` | `18543` | its port |
| `NEXUSWAVE_WEB_UPSTREAM` | `http://127.0.0.1:18190` | the server |
| `NEXUSWAVE_WEB_ROOT` | `/opt/nexuswave/studio/current/dist` | the files of Studio |
| `NEXUSWAVE_WEB_CERT`, `NEXUSWAVE_WEB_KEY` | the credentials of the service | certificate and key |
| `NEXUSWAVE_WEB_SOURCE` | empty | local address of its connections to the server |

`NEXUSWAVE_TRUSTED_PROXY` is a setting of the server, empty by default: the loopback address of a proxy of the same machine. A connection from that address, and no other, may name the client in `x-real-ip`, which the limit of failed attempts and the audit log then use. The HTTPS front sends it; an installation sets both to `127.0.0.2`.

## Protections

On by default; `0` switches one off.

| Setting | What it does |
|---|---|
| `NEXUSWAVE_SECURITY_HEADERS` | every answer of the API carries `nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, a `Content-Security-Policy` that loads nothing and `Cache-Control: no-store` |
| `NEXUSWAVE_HOST_CHECK` | while reading is open on loopback (no read token, no required login, no trusted proxy), a request whose `Host` is a name other than `localhost` or `NEXUSWAVE_HOST` gets `421` `wrong_host`, so that a page of another site cannot read by pointing its name at this machine. Addresses are always accepted and `/healthz` is not checked. A proxy of this machine that passes on a public name needs `NEXUSWAVE_TRUSTED_PROXY`, a read login or this setting at `0` |
| `NEXUSWAVE_EVENTS_RECHECK` | before the event socket sends, the login of each client is looked at again; a socket whose session ended, expired or whose account was removed is closed. A listening socket does not keep its session alive |

`NEXUSWAVE_SESSIONS_PER_ACCOUNT` (16, `0`: no limit of its own) is how many sessions one account holds at once; the next sign in ends its oldest one. The server holds 256 in all.

## Failed attempts

The message route counts the failed tokens of each client address; the administration routes (sign in, accounts, updates, system, alarms, orders and chains) share one count of their own, and the reads another. At `NEXUSWAVE_AUTH_MAX_FAILURES` (10) within `NEXUSWAVE_AUTH_WINDOW_MS` (60000) that address gets `429` until the window ends, with a right token too; `0` switches the limit off. Clients behind one proxy or one address translator share the count. The count is kept in memory.
