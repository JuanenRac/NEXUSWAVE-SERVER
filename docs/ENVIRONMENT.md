# Environment

See `.env.example`. The server listens on loopback unless told otherwise, and then needs `NEXUSWAVE_READ_TOKEN` or, to leave reading open to anyone who reaches it, `NEXUSWAVE_ALLOW_OPEN_READ=1`.

## Read login

It is off by default. With `NEXUSWAVE_READ_TOKEN` set (24 characters or more, different from the ingest token), `/api/v1/info`, `/api/v1/nodes`, `/api/v1/chain` and the WebSocket need `Authorization: Bearer <token>`; `/healthz` stays open. A wrong token counts towards the same limit as below, in a count of its own; a request without the header is refused and not counted. NEXUSWAVE-STUDIO asks the person for the token and sends it on its reads, and the clients of NEXUSWAVE-SDK take it as an argument (their TypeScript event socket needs Node.js for it, because a browser cannot add a header to a WebSocket). The token travels in clear over HTTP.

## Data and accounts

The data folder, the accounts, the second factor, the audit log and backup are in [ACCOUNTS.md](ACCOUNTS.md).

## Updates

Off by default; see [UPDATES.md](UPDATES.md).

## Failed attempts

The message route counts the failed tokens of each client address. At `NEXUSWAVE_AUTH_MAX_FAILURES` (10) within `NEXUSWAVE_AUTH_WINDOW_MS` (60000) that address gets `429` until the window ends, with a right token too; `0` switches the limit off. Clients behind one proxy or one address translator share the count. The count is kept in memory.
