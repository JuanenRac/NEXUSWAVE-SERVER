# Integration

Nodes publish NEXUSWAVE-CORE envelopes to MQTT topics `nexuswave/<node>/...` or post them over HTTP. Studio reads the routes and the WebSocket.

The user, password and TLS of the broker are in [ENVIRONMENT.md](ENVIRONMENT.md#mqtt-broker).

## Chain status over MQTT

Each node publishes the status of its audio chain to `nexuswave/<node>/chain` (QoS 1, retained): one JSON object with the fields of `ChainNode` of the contract, not an envelope. The server subscribes to `nexuswave/+/chain` when `NEXUSWAVE_MQTT_URL` is set and `NEXUSWAVE_SIMULATE_CHAIN` is not `1`, keeps the last valid message of each node and answers `GET /api/v1/chain` with them (never marked as simulated). A message is taken only when its payload follows `ChainNode` and its `node_id` is the one of the topic; an empty payload removes the node, and a node older than `NEXUSWAVE_CHAIN_STALE_MS` (10000 by default) leaves the answer. A message whose `updated_ms` is more than `NEXUSWAVE_CHAIN_MAX_SKEW_MS` (5000 by default) ahead of the clock of the server is refused; one ahead within that margin is kept with the time of arrival. The clocks of the nodes and of the server have to agree within that margin. The tests use doubles of the MQTT client: no broker has been tried.
