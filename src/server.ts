// NEXUSWAVE-SERVER - entry point: HTTP, WebSocket and MQTT.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import { connect } from "mqtt";
import { mkdtemp } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ReadGuard } from "./access";
import { createApp } from "./app";
import { ChainFeed, connectChainFeed, noChain, simulatedChainFrom } from "./chain";
import { loadConfig } from "./config";
import { readEnvelope } from "./contracts";
import { attachEvents } from "./events";
import { FailureLimiter } from "./limiter";
import { NodeRegistry } from "./registry";
import type { UpdateBackend } from "./maintenance/engine";
import { HelperClient } from "./maintenance/service";
import { simulatedEngine } from "./update/simulator";

const config = loadConfig(process.env);
const registry = new NodeRegistry();
const state = (): string => JSON.stringify({ type: "state", nodes: registry.list(Date.now()) });
let broadcast = (): void => {};
// The chain comes from the simulation when that is asked for; otherwise from what the nodes publish over MQTT, and with no broker, empty.
const chainFeed = new ChainFeed(config.chainStaleMs, config.chainMaxSkewMs);
const chainSource = config.simulateChain ? simulatedChainFrom(Date.now()) : config.mqttUrl !== null ? chainFeed.source : noChain;
const limiter = new FailureLimiter(config.authMaxFailures, config.authWindowMs);
// One guard for the routes and the event socket, so that both count the same failed reads.
const reads = new ReadGuard(config.readToken, new FailureLimiter(config.authMaxFailures, config.authWindowMs));
let updater: UpdateBackend | null = null;
if (config.update === "helper") updater = new HelperClient(config.maintSocket);
if (config.update === "simulate") updater = (await simulatedEngine(await mkdtemp(join(tmpdir(), "nexuswave-update-")))).engine;
const updates = { adminToken: config.adminToken, backend: updater, limiter: new FailureLimiter(config.authMaxFailures, config.authWindowMs) };
const server = createServer(createApp(registry, config.ingestToken, () => broadcast(), chainSource, limiter, reads, updates));
broadcast = attachEvents(server, state, config.eventsMaxClients, reads);

if (config.mqttUrl !== null) {
  const broker = connect(config.mqttUrl);
  broker.on("connect", () => broker.subscribe("nexuswave/+/#"));
  broker.on("error", (error) => console.error("MQTT:", error.message));
  if (!config.simulateChain) connectChainFeed(broker, chainFeed);
  broker.on("message", (topic, data) => {
    // The status of the chain is not an envelope: the feed takes it and the registry does not see it.
    if (chainFeed.accepts(topic)) return;
    const message = readEnvelope(data);
    if (message !== null && registry.record(message, Date.now())) broadcast();
  });
}

server.listen(config.port, config.host, () => console.log(`NEXUSWAVE-SERVER on ${config.host}:${config.port}`));
