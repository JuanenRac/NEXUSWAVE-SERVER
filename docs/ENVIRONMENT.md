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
| `NEXUSWAVE_RATE_LIMIT_PER_MINUTE` | 0: no limit | [ROUTES.md](ROUTES.md) |
| `NEXUSWAVE_EVENTS_MAX_CLIENTS` | 64 | [ROUTES.md](ROUTES.md) |
| `NEXUSWAVE_TRUSTED_PROXY` | empty | below |
| `NEXUSWAVE_MQTT_URL` | empty: no MQTT | [INTEGRATION.md](INTEGRATION.md) |
| `NEXUSWAVE_SIMULATE_CHAIN` | off | [INTEGRATION.md](INTEGRATION.md) |
| `NEXUSWAVE_CHAIN_STALE_MS`, `NEXUSWAVE_CHAIN_MAX_SKEW_MS` | 10000, 5000 | [INTEGRATION.md](INTEGRATION.md) |
| `NEXUSWAVE_REDUNDANCY_CONFIG` | empty: the default switch settings | [REDUNDANCY.md](REDUNDANCY.md) |
| `NEXUSWAVE_COMMAND_ACK_MS` | 5000 | [ALARMS_AND_COMMANDS.md](ALARMS_AND_COMMANDS.md) |
| `NEXUSWAVE_UPDATE`, `NEXUSWAVE_UPDATE_SIMULATE`, `NEXUSWAVE_MAINT_SOCKET` | off, off, `/run/nexuswave-maintenance/helper.sock` | [UPDATES.md](UPDATES.md) |
| `NEXUSWAVE_RESTART` | off | below |

The settings of the update helper are in [UPDATES.md](UPDATES.md) and those of the HTTPS front below.

The server listens on loopback unless told otherwise, and then needs `NEXUSWAVE_READ_TOKEN` or, to leave reading open to anyone who reaches it, `NEXUSWAVE_ALLOW_OPEN_READ=1`.

## Read login

It is off by default. With `NEXUSWAVE_READ_TOKEN` set (24 characters or more, different from the ingest token), `/api/v1/info`, `/api/v1/nodes`, `/api/v1/chain` and the WebSocket need `Authorization: Bearer <token>`; `/healthz` stays open. A wrong token counts towards the same limit as below, in a count of its own; a request without the header is refused and not counted. NEXUSWAVE-STUDIO asks the person for the token and sends it on its reads, and the clients of NEXUSWAVE-SDK take it as an argument (their TypeScript event socket needs Node.js for it, because a browser cannot add a header to a WebSocket). The token travels in clear over HTTP.

## Data and accounts

The data folder, the accounts, the second factor, the audit log and backup are in [ACCOUNTS.md](ACCOUNTS.md).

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

## Failed attempts

The message route counts the failed tokens of each client address. At `NEXUSWAVE_AUTH_MAX_FAILURES` (10) within `NEXUSWAVE_AUTH_WINDOW_MS` (60000) that address gets `429` until the window ends, with a right token too; `0` switches the limit off. Clients behind one proxy or one address translator share the count. The count is kept in memory.
