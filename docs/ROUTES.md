# Routes

| Method | Path | Who |
|---|---|---|
| GET | `/healthz` | anyone who reaches the server |
| GET | `/api/v1/info` | anyone who reaches the server |
| GET | `/api/v1/nodes` | anyone who reaches the server (no login yet) |
| GET | `/api/v1/chain` | anyone who reaches the server (no login yet); simulated values only with `NEXUSWAVE_SIMULATE_CHAIN=1`, otherwise an empty list |
| POST | `/api/v1/messages` | bearer `NEXUSWAVE_INGEST_TOKEN` |
| WebSocket | `/api/v1/events` | same host; sends the node list |
