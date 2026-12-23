# Architecture

The server knows the state of the nodes and serves it to the clients. It is not in the path of the audio: the nodes keep working without it.

| Part | Files | What it does |
|---|---|---|
| Entry and settings | `src/server.ts`, `src/config.ts` | reads the environment, starts HTTP, WebSocket and MQTT, saves and stops |
| Routes | `src/app.ts`, `src/access.ts`, `src/limiter.ts` | the HTTP routes, who may read and send, failed attempts |
| Messages and nodes | `src/contracts.ts`, `src/registry.ts` | the envelope of the contract and the node list |
| Chain status | `src/chain.ts` | what each node publishes over MQTT, or simulated values |
| Main and backup chain | `src/redundancy/` | the switch rules of NEXUSWAVE-CORE, a simulated chain and its routes |
| Events | `src/events.ts` | the WebSocket |
| Accounts | `src/accounts/` | users, roles, sessions, second factor, audit log |
| System | `src/system/` | health, logs, diagnostics, restart |
| Updates | `src/update/`, `src/maintenance/` | routes of the server and the helper that installs |
| HTTPS front | `src/web/` | serves Studio and passes the API on |
| Storage | `src/storage.ts` | the files of the data folder |

Three programs are built: `dist/server.mjs`, `dist/maintenance.mjs` and `dist/web.mjs`. The contract comes from NEXUSWAVE-API, with a copy in `docs/contract/`.
