// NEXUSWAVE-SERVER - tests of the chain status that the nodes publish over MQTT, with doubles of the client (no broker, no network).
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { createApp } from "../src/app";
import {
  CHAIN_QOS,
  CHAIN_STALE_MS,
  CHAIN_TOPIC_FILTER,
  ChainFeed,
  connectChainFeed,
  parseChainNode,
  simulatedChain,
  type ChainMqttClient,
  type ChainNode,
} from "../src/chain";
import { loadConfig } from "../src/config";
import { NodeRegistry } from "../src/registry";
import { problems, type Schema } from "./contract_check";

const chainSchema: Schema = { $ref: "#/components/schemas/ChainStatus" };
const NOW = 1_700_000_000_000;

const node = (id: string, updatedMs: number, change: Partial<ChainNode> = {}): ChainNode => ({
  node_id: id,
  level_dbfs: -12.5,
  clock_drift_ppm: 3.2,
  rtp: { received: 100, lost: 1, reordered: 2 },
  peak_limiter: { enabled: true, active: false },
  rds: { pi: "C0DE", ps: "NEXUS" },
  updated_ms: updatedMs,
  ...change,
});
const bytes = (value: unknown): Uint8Array => Buffer.from(typeof value === "string" ? value : JSON.stringify(value), "utf8");

/** A double of the MQTT client: it keeps the subscriptions and lets the test send messages as the broker would. */
class FakeClient extends EventEmitter {
  readonly subscriptions: Array<{ topic: string; qos: number }> = [];
  subscribe(topic: string, options: { qos: 0 | 1 | 2 }): void {
    this.subscriptions.push({ topic, qos: options.qos });
  }
  deliver(topic: string, payload: Uint8Array): void {
    this.emit("message", topic, payload);
  }
}

test("the feed subscribes to the topic of the contract with its QoS and takes what the broker delivers", () => {
  const client = new FakeClient();
  const feed = new ChainFeed();
  let changes = 0;
  connectChainFeed(client as unknown as ChainMqttClient, feed, () => changes++);
  assert.deepEqual(client.subscriptions, [{ topic: "nexuswave/+/chain", qos: 1 }]);
  assert.equal(CHAIN_TOPIC_FILTER, "nexuswave/+/chain");
  assert.equal(CHAIN_QOS, 1);
  client.deliver("nexuswave/ip-mpx-1/chain", bytes(node("ip-mpx-1", NOW)));
  client.deliver("nexuswave/ip-mpx-1/chain", bytes("not json"));
  assert.equal(changes, 1);
  assert.deepEqual(feed.source(NOW + 500).nodes.map((item) => item.node_id), ["ip-mpx-1"]);
});

test("the answer of the feed follows the contract, is not simulated and is sorted by node", () => {
  const feed = new ChainFeed();
  feed.handle("nexuswave/zeta/chain", bytes(node("zeta", NOW)));
  feed.handle("nexuswave/alpha/chain", bytes(node("alpha", NOW - 1000, { peak_limiter: { enabled: true, active: true } })));
  const answer = feed.source(NOW + 100);
  assert.equal(answer.simulated, false);
  assert.deepEqual(answer.nodes.map((item) => item.node_id), ["alpha", "zeta"]);
  assert.deepEqual(problems(answer, chainSchema, "chain"), []);
});

test("a node that stopped publishing leaves the answer after the stale time", () => {
  const feed = new ChainFeed(5000);
  feed.handle("nexuswave/ip-mpx-1/chain", bytes(node("ip-mpx-1", NOW)));
  assert.equal(feed.source(NOW + 5000).nodes.length, 1);
  assert.equal(feed.source(NOW + 5001).nodes.length, 0);
  assert.equal(CHAIN_STALE_MS, 10_000);
  assert.equal(new ChainFeed().source(NOW + 9999).nodes.length, 0);
});

test("an empty retained payload removes the node, and a newer status replaces an older one but not the other way round", () => {
  const feed = new ChainFeed();
  assert.equal(feed.handle("nexuswave/a/chain", bytes(node("a", NOW + 2000, { level_dbfs: -3 }))), true);
  assert.equal(feed.handle("nexuswave/a/chain", bytes(node("a", NOW + 1000, { level_dbfs: -9 }))), false);
  assert.equal(feed.source(NOW + 2500).nodes[0].level_dbfs, -3);
  assert.equal(feed.handle("nexuswave/a/chain", bytes(node("a", NOW + 3000, { level_dbfs: -4 }))), true);
  assert.equal(feed.source(NOW + 3500).nodes[0].level_dbfs, -4);
  assert.equal(feed.handle("nexuswave/a/chain", new Uint8Array(0)), true);
  assert.equal(feed.handle("nexuswave/a/chain", new Uint8Array(0)), false);
  assert.equal(feed.source(NOW + 3500).nodes.length, 0);
});

test("messages that do not follow the contract are not taken", () => {
  const feed = new ChainFeed();
  const good = node("a", NOW);
  const bad: Array<[string, unknown]> = [
    ["nexuswave/a/chain", { ...good, extra: 1 }],
    ["nexuswave/a/chain", { ...good, level_dbfs: 1 }],
    ["nexuswave/a/chain", { ...good, level_dbfs: "-3" }],
    ["nexuswave/a/chain", { ...good, clock_drift_ppm: null }],
    ["nexuswave/a/chain", { ...good, node_id: "Bad Node" }],
    ["nexuswave/a/chain", { ...good, node_id: "b" }],
    ["nexuswave/b/chain", good],
    ["nexuswave/a/chain", { ...good, rtp: { received: 1, lost: 0 } }],
    ["nexuswave/a/chain", { ...good, rtp: { received: -1, lost: 0, reordered: 0 } }],
    ["nexuswave/a/chain", { ...good, rtp: { received: 1.5, lost: 0, reordered: 0 } }],
    ["nexuswave/a/chain", { ...good, peak_limiter: { enabled: false, active: true } }],
    ["nexuswave/a/chain", { ...good, peak_limiter: { enabled: 1, active: false } }],
    ["nexuswave/a/chain", { ...good, rds: { pi: "c0de", ps: "" } }],
    ["nexuswave/a/chain", { ...good, rds: { pi: "C0DE", ps: "NINECHARS" } }],
    ["nexuswave/a/chain", { ...good, updated_ms: -1 }],
    ["nexuswave/a/chain", [good]],
    ["nexuswave/a/chain", "null"],
    ["nexuswave/a/chain", "{"],
    ["nexuswave/a/chain", "x".repeat(5000)],
    ["nexuswave/a/state", good],
    ["nexuswave/a/chain/extra", good],
    ["other/a/chain", good],
    ["nexuswave/A/chain", good],
  ];
  for (const [topic, value] of bad) assert.equal(feed.handle(topic, bytes(value)), false, `${topic} ${JSON.stringify(value).slice(0, 60)}`);
  assert.equal(feed.source(NOW).nodes.length, 0);
  assert.equal(parseChainNode(good)?.node_id, "a");
  assert.equal(feed.accepts("nexuswave/a/chain"), true);
  assert.equal(feed.accepts("nexuswave/a/state"), false);
});

test("the number of nodes is bounded", () => {
  const feed = new ChainFeed();
  let taken = 0;
  for (let index = 0; index < 300; index++) if (feed.handle(`nexuswave/n${index}/chain`, bytes(node(`n${index}`, NOW)))) taken++;
  assert.equal(taken, 256);
  assert.equal(feed.handle("nexuswave/n0/chain", bytes(node("n0", NOW + 1))), true);
});

test("what the simulation writes is read back by the feed unchanged", () => {
  const feed = new ChainFeed();
  for (const item of simulatedChain(NOW).nodes) assert.equal(feed.handle(`nexuswave/${item.node_id}/chain`, bytes(item)), true);
  assert.deepEqual(feed.source(NOW).nodes, simulatedChain(NOW).nodes);
});

test("the settings read the stale time and refuse values outside its range", () => {
  assert.equal(loadConfig({}).chainStaleMs, 10_000);
  assert.equal(loadConfig({ NEXUSWAVE_CHAIN_STALE_MS: "30000" }).chainStaleMs, 30_000);
  for (const value of ["999", "3600001", "abc", "1.5"]) assert.throws(() => loadConfig({ NEXUSWAVE_CHAIN_STALE_MS: value }), value);
});

test("the route answers with what the nodes published, with the same contract as the simulation", async () => {
  const feed = new ChainFeed();
  const client = new FakeClient();
  connectChainFeed(client as unknown as ChainMqttClient, feed);
  client.deliver("nexuswave/ip-mpx-1/chain", bytes(node("ip-mpx-1", Date.now())));
  const server = createApp(new NodeRegistry(), null, () => {}, feed.source).listen(0, "127.0.0.1");
  await once(server, "listening");
  const response = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/chain`);
  const body = (await response.json()) as { simulated: boolean; nodes: ChainNode[] };
  assert.equal(response.status, 200);
  assert.deepEqual(problems(body, chainSchema, "chain"), []);
  assert.equal(body.simulated, false);
  assert.deepEqual(body.nodes.map((item) => item.node_id), ["ip-mpx-1"]);
  server.closeAllConnections();
  server.close();
});

const meters = {
  window_ms: 500,
  input: { left: { peak_dbfs: -6, rms_dbfs: -15.2 }, right: { peak_dbfs: -120, rms_dbfs: -120 }, silence: false, clipped_samples: 3 },
  mpx: { deviation_khz: 41.2, pilot_percent: 9.01 },
};

test("a node may report meters and say that its values are simulated; the answer is then marked", () => {
  const feed = new ChainFeed();
  assert.equal(feed.handle("nexuswave/a/chain", bytes(node("a", NOW, { simulated: true, meters }))), true);
  feed.handle("nexuswave/b/chain", bytes(node("b", NOW)));
  const answer = feed.source(NOW);
  assert.equal(answer.simulated, true);
  assert.deepEqual(answer.nodes[0]?.meters, meters);
  assert.equal(answer.nodes[1]?.simulated, undefined);
  assert.deepEqual(problems(answer, chainSchema, "chain"), []);
});

test("meters out of the contract are refused with the whole message", () => {
  const feed = new ChainFeed();
  const bad = [
    { meters: {} },
    { meters: { window_ms: 0 } },
    { meters: { window_ms: 500, extra: 1 } },
    { meters: { window_ms: 500, input: { ...meters.input, left: { peak_dbfs: 1, rms_dbfs: -3 } } } },
    { meters: { window_ms: 500, input: { ...meters.input, silence: "no" } } },
    { meters: { window_ms: 500, mpx: { pilot_percent: -1 } } },
    { meters: { window_ms: 500, mpx: { loudness: 1 } } },
    { simulated: "yes" },
  ];
  for (const change of bad) assert.equal(feed.handle("nexuswave/a/chain", bytes({ ...node("a", NOW), ...change })), false, JSON.stringify(change));
  assert.deepEqual(feed.source(NOW).nodes, []);
});

test("the meters are answered only to who asks for them", async () => {
  const feed = new ChainFeed();
  feed.handle("nexuswave/a/chain", bytes(node("a", Date.now(), { simulated: true, meters })));
  const server = createApp(new NodeRegistry(), null, () => {}, feed.source).listen(0, "127.0.0.1");
  await once(server, "listening");
  const at = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/chain`;
  try {
    const plain = (await (await fetch(at)).json()) as { simulated: boolean; nodes: ChainNode[] };
    assert.equal(plain.simulated, true);
    assert.deepEqual(Object.keys(plain.nodes[0] as ChainNode).sort(), ["clock_drift_ppm", "level_dbfs", "node_id", "peak_limiter", "rds", "rtp", "updated_ms"]);
    const full = (await (await fetch(`${at}?detail=meters`)).json()) as { nodes: ChainNode[] };
    assert.deepEqual(full.nodes[0]?.meters, meters);
    assert.equal(full.nodes[0]?.simulated, true);
  } finally {
    server.close();
  }
});
