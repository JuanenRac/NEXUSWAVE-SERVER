# Environment

See `.env.example`. The server listens on loopback unless told otherwise, and then needs `NEXUSWAVE_READ_TOKEN` or, to leave reading open to anyone who reaches it, `NEXUSWAVE_ALLOW_OPEN_READ=1`.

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
