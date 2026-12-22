// NEXUSWAVE-SERVER - tests of the status of the audio chain.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import assert from "node:assert/strict";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { createApp } from "../src/app";
import { noChain, simulatedChain } from "../src/chain";
import { loadConfig } from "../src/config";
import { NodeRegistry } from "../src/registry";

type Schema = Record<string, unknown>;
const contract = JSON.parse(
  readFileSync(fileURLToPath(new URL("../docs/contract/nexuswave-server.openapi.json", import.meta.url)), "utf8"),
) as { components: { schemas: Record<string, Schema> } };

/** Problems of a value against a schema of the contract (type, range, pattern, required and closed objects). */
function problems(value: unknown, schema: Schema, where: string): string[] {
  const ref = schema.$ref as string | undefined;
  if (ref !== undefined) return problems(value, contract.components.schemas[ref.split("/").pop() as string], where);
  const found: string[] = [];
  const type = schema.type as string;
  if (type === "object") {
    if (typeof value !== "object" || value === null || Array.isArray(value)) return [`${where}: not an object`];
    const record = value as Record<string, unknown>;
    const properties = (schema.properties ?? {}) as Record<string, Schema>;
    for (const key of (schema.required ?? []) as string[]) if (!(key in record)) found.push(`${where}.${key}: missing`);
    for (const key of Object.keys(record)) {
      if (!(key in properties)) found.push(`${where}.${key}: not in the contract`);
      else found.push(...problems(record[key], properties[key], `${where}.${key}`));
    }
  } else if (type === "array") {
    if (!Array.isArray(value)) return [`${where}: not an array`];
    value.forEach((item, index) => found.push(...problems(item, schema.items as Schema, `${where}[${index}]`)));
  } else if (type === "boolean") {
    if (typeof value !== "boolean") found.push(`${where}: not a boolean`);
  } else if (type === "string") {
    if (typeof value !== "string") return [`${where}: not a string`];
    if (typeof schema.pattern === "string" && !new RegExp(schema.pattern).test(value)) found.push(`${where}: pattern`);
    if (typeof schema.maxLength === "number" && value.length > schema.maxLength) found.push(`${where}: too long`);
  } else {
    if (typeof value !== "number" || !Number.isFinite(value)) return [`${where}: not a number`];
    if (type === "integer" && !Number.isInteger(value)) found.push(`${where}: not an integer`);
    if (typeof schema.minimum === "number" && value < schema.minimum) found.push(`${where}: below the minimum`);
    if (typeof schema.maximum === "number" && value > schema.maximum) found.push(`${where}: above the maximum`);
  }
  return found;
}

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
