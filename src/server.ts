// NEXUSWAVE-SERVER - entry point: HTTP, WebSocket and MQTT.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import { connect } from "mqtt";
import { createServer } from "node:http";
import { WebSocket, WebSocketServer } from "ws";
import { createApp } from "./app";
import { noChain, simulatedChain } from "./chain";
import { loadConfig } from "./config";
import { parseEnvelope } from "./contracts";
import { NodeRegistry } from "./registry";

const config = loadConfig(process.env);
const registry = new NodeRegistry();
const sockets = new WebSocketServer({ noServer: true });
const state = (): string => JSON.stringify({ type: "state", nodes: registry.list(Date.now()) });
const broadcast = (): void => {
  for (const client of sockets.clients) if (client.readyState === WebSocket.OPEN) client.send(state());
};
const server = createServer(createApp(registry, config.ingestToken, broadcast, config.simulateChain ? simulatedChain : noChain));

server.on("upgrade", (request, socket, head) => {
  // Only same-machine or non-browser clients: a page of another origin must not read the state.
  const origin = request.headers.origin;
  if (request.url !== "/api/v1/events" || (origin !== undefined && new URL(origin).host !== request.headers.host)) {
    socket.destroy();
    return;
  }
  sockets.handleUpgrade(request, socket, head, (client) => client.send(state()));
});

if (config.mqttUrl !== null) {
  const broker = connect(config.mqttUrl);
  broker.on("connect", () => broker.subscribe("nexuswave/+/#"));
  broker.on("error", (error) => console.error("MQTT:", error.message));
  broker.on("message", (_topic, data) => {
    let value: unknown;
    try {
      value = JSON.parse(data.toString("utf8"));
    } catch {
      return;
    }
    const message = parseEnvelope(value);
    if (message !== null && registry.record(message, Date.now())) broadcast();
  });
}

server.listen(config.port, config.host, () => console.log(`NEXUSWAVE-SERVER on ${config.host}:${config.port}`));
