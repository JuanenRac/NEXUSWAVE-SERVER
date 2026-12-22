# Routes

| Method | Path | Who |
|---|---|---|
| GET | `/healthz` | anyone who reaches the server, always |
| GET | `/api/v1/info` | anyone who reaches the server; bearer `NEXUSWAVE_READ_TOKEN` when it is set |
| GET | `/api/v1/nodes` | anyone who reaches the server; bearer `NEXUSWAVE_READ_TOKEN` when it is set |
| GET | `/api/v1/chain` | anyone who reaches the server, bearer `NEXUSWAVE_READ_TOKEN` when it is set; simulated values with `NEXUSWAVE_SIMULATE_CHAIN=1`, otherwise the last status that each node published to `nexuswave/<node>/chain` over MQTT (an empty list without a broker) |
| POST | `/api/v1/messages` | bearer `NEXUSWAVE_INGEST_TOKEN`; after too many failed tokens an address gets `429` with `Retry-After` |
| WebSocket | `/api/v1/events` | same host, and the header `Authorization: Bearer NEXUSWAVE_READ_TOKEN` when it is set; sends the node list; at most `NEXUSWAVE_EVENTS_MAX_CLIENTS` clients, which only listen |
