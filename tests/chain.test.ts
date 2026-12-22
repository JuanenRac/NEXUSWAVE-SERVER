// NEXUSWAVE-SERVER - tests of the status of the audio chain.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import type { AddressInfo } from "node:net";
import { createApp } from "../src/app";
import { noChain, simulatedChain, simulatedChainFrom } from "../src/chain";
import { loadConfig } from "../src/config";
import { NodeRegistry } from "../src/registry";
import { problems, type Schema } from "./contract_check";

const status = (nowMs: number): unknown => simulatedChain(nowMs);
const chainSchema: Schema = { $ref: "#/components/schemas/ChainStatus" };

test("the simulated chain follows the contract at many moments", () => {
  for (let step = 0; step < 400; step++) {
    const nowMs = 1_700_000_000_000 + step * 13_337;
    assert.deepEqual(problems(status(nowMs), chainSchema, "chain"), [], `at ${nowMs}`);
  }
});

test("the simulated chain is a pure function of time and is marked as simulated", () => {
  assert.deepEqual(simulatedChain(123_456), simulatedChain(123_456));
  assert.equal(simulatedChain(0).simulated, true);
  assert.equal(simulatedChain(0).nodes.length, 2);
});

test("the counters only grow and the limiter is never active when it is off", () => {
  let before = simulatedChain(0);
  for (let step = 1; step < 300; step++) {
    const now = simulatedChain(step * 4000);
    now.nodes.forEach((node, index) => {
      const old = before.nodes[index];
      assert.ok(node.rtp.received >= old.rtp.received && node.rtp.lost >= old.rtp.lost && node.rtp.reordered >= old.rtp.reordered);
      assert.ok(node.rtp.lost <= node.rtp.received && node.rtp.reordered <= node.rtp.received);
      if (!node.peak_limiter.enabled) assert.equal(node.peak_limiter.active, false);
    });
    before = now;
  }
});

test("the RTP counters count from the start of the simulated stream and not from 1970", () => {
  const started = Date.UTC(2026, 0, 1);
  const source = simulatedChainFrom(started);
  for (const node of source(started).nodes) assert.deepEqual(node.rtp, { received: 0, lost: 0, reordered: 0 });
  // one packet every 20 ms: an hour of stream is 180 000 packets
  for (const node of source(started + 3_600_000).nodes) assert.equal(node.rtp.received, 180_000);
  // a clock set back before the start never gives a negative count
  for (const node of source(started - 5000).nodes) assert.equal(node.rtp.received, 0);
  assert.equal(source(started).nodes[0].updated_ms, started);
});

test("the limiter of the simulation is seen both active and inactive", () => {
  const states = new Set<boolean>();
  for (let step = 0; step < 600; step++) states.add(simulatedChain(step * 1000).nodes[1].peak_limiter.active);
  assert.deepEqual([...states].sort(), [false, true]);
});

test("the empty chain has no nodes and is not marked as simulated", () => {
  assert.deepEqual(noChain(5), { simulated: false, nodes: [] });
  assert.deepEqual(problems(noChain(5), chainSchema, "chain"), []);
});

test("the settings switch the simulation on only with 1", () => {
  assert.equal(loadConfig({}).simulateChain, false);
  assert.equal(loadConfig({ NEXUSWAVE_SIMULATE_CHAIN: "yes" }).simulateChain, false);
  assert.equal(loadConfig({ NEXUSWAVE_SIMULATE_CHAIN: "1" }).simulateChain, true);
});

test("the route answers with no nodes by default and with the simulation when it is given", async () => {
  for (const [source, simulated] of [[undefined, false], [simulatedChain, true]] as const) {
    const server = createApp(new NodeRegistry(), null, () => {}, source).listen(0, "127.0.0.1");
    await once(server, "listening");
    const response = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/chain`);
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.deepEqual(problems(body, chainSchema, "chain"), []);
    assert.equal((body as { simulated: boolean }).simulated, simulated);
    server.closeAllConnections();
    server.close();
  }
});

test("the checker of the test notices a value outside the contract", () => {
  const good = simulatedChain(1000);
  const bad = { ...good, nodes: [{ ...good.nodes[0], level_dbfs: 3, rds: { pi: "zz", ps: "TOOLONGNAME" }, extra: 1 }] };
  assert.ok(problems(bad, chainSchema, "chain").length >= 4);
});
