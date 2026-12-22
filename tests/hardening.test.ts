// NEXUSWAVE-SERVER - names that exist on every object, unknown keys, non-finite numbers and the edges of the bearer token.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import type { AddressInfo } from "node:net";
import { createApp } from "../src/app";
import { ChainFeed } from "../src/chain";
import { parseEnvelope } from "../src/contracts";
import { NodeRegistry } from "../src/registry";

const token = "test-token-with-enough-characters";
const message = { schema_version: "0.0.1", msg_type: "state.heartbeat", msg_id: "1", timestamp_ms: 1, source: "mpx-1", payload: {} };
const node = {
  node_id: "audio-dsp-1",
  level_dbfs: -12,
  clock_drift_ppm: 1,
  rtp: { received: 10, lost: 0, reordered: 0 },
  peak_limiter: { enabled: false, active: false },
  rds: { pi: "C201", ps: "NEXUS" },
  updated_ms: 1000,
};
const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

async function post(authorization: string | undefined, body: string, registry = new NodeRegistry()): Promise<number> {
  const server = createApp(registry, token).listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (authorization !== undefined) headers.authorization = authorization;
    const response = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/messages`, { method: "POST", headers, body });
    await response.text();
    return response.status;
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

test("a node named like a property every object has is an ordinary node and changes nothing else", () => {
  const registry = new NodeRegistry();
  for (const source of ["constructor", "tostring", "hasownproperty", "valueof"]) {
    const sent = parseEnvelope({ ...message, source });
    assert.ok(sent, source);
    assert.ok(registry.record(sent, 1000), source);
  }
  assert.deepEqual(registry.list(1000).map((state) => state.node_id).sort(), ["constructor", "hasownproperty", "tostring", "valueof"]);
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
  assert.equal(Object.keys(Object.prototype).length, 0);
});

test("a name with underscores such as __proto__ is not a node id, as a source or as a destination", () => {
  assert.equal(parseEnvelope({ ...message, source: "__proto__" }), null);
  assert.equal(parseEnvelope({ ...message, destination: "__proto__" }), null);
  assert.equal(parseEnvelope({ ...message, source: "constructor", destination: "prototype" })?.destination, "prototype");
});

test("a __proto__ key in the body is an unknown key: the message is refused and no prototype changes", async () => {
  const registry = new NodeRegistry();
  const body = '{"schema_version":"0.0.1","msg_type":"state.heartbeat","msg_id":"1","timestamp_ms":1,"source":"mpx-1","payload":{},"__proto__":{"polluted":true}}';
  assert.equal(await post(`Bearer ${token}`, body, registry), 400);
  assert.deepEqual(registry.list(1000), []);
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
  const inside = '{"schema_version":"0.0.1","msg_type":"state.heartbeat","msg_id":"1","timestamp_ms":1,"source":"mpx-1","payload":{"__proto__":{"polluted":true}}}';
  assert.equal(await post(`Bearer ${token}`, inside, registry), 202);
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
});

test("the bearer token must match whole: scheme, spacing and the last character count", async () => {
  const body = JSON.stringify(message);
  assert.equal(await post(`Bearer ${token}`, body), 202);
  for (const authorization of [`bearer ${token}`, `Bearer  ${token}`, `Bearer ${token}x`, `Bearer ${token.slice(0, -1)}`, "Bearer", "Bearer "]) {
    assert.equal(await post(authorization, body), 401, JSON.stringify(authorization));
  }
  assert.equal(await post(undefined, body), 401);
});

test("a chain status with a value that is not finite or is out of range is dropped", () => {
  const feed = new ChainFeed();
  const send = (value: unknown) => feed.handle("nexuswave/audio-dsp-1/chain", bytes(JSON.stringify(value)));
  assert.equal(send(node), true);
  // JSON text can carry a number too large for a double: it parses as infinity.
  const text = (field: string, number: string) => JSON.stringify(node).replace(new RegExp(`"${field}":[^,}]+`), `"${field}":${number}`);
  assert.equal(feed.handle("nexuswave/audio-dsp-1/chain", bytes(text("level_dbfs", "-1e999"))), false);
  assert.equal(feed.handle("nexuswave/audio-dsp-1/chain", bytes(text("clock_drift_ppm", "1e999"))), false);
  assert.equal(feed.handle("nexuswave/audio-dsp-1/chain", bytes(text("level_dbfs", "0.1"))), false);
  assert.equal(feed.handle("nexuswave/audio-dsp-1/chain", bytes(text("updated_ms", "1e999"))), false);
  assert.equal(feed.handle("nexuswave/audio-dsp-1/chain", bytes(text("updated_ms", "9007199254740993"))), false);
  assert.equal(feed.source(1000).nodes.length, 1);
  assert.equal(send({ ...node, level_dbfs: null }), false);
});

test("a chain topic named like an object property is an ordinary node, and an unknown key in its status is refused", () => {
  const feed = new ChainFeed();
  assert.equal(feed.handle("nexuswave/constructor/chain", bytes(JSON.stringify({ ...node, node_id: "constructor" }))), true);
  assert.deepEqual(feed.source(1000).nodes.map((entry) => entry.node_id), ["constructor"]);
  assert.equal(feed.handle("nexuswave/audio-dsp-1/chain", bytes(JSON.stringify({ ...node, extra: 1 }))), false);
  assert.equal(feed.handle("nexuswave/audio-dsp-1/chain", bytes(`{"__proto__":{"x":1},${JSON.stringify(node).slice(1)}`)), false);
  assert.equal(feed.handle("nexuswave/__proto__/chain", bytes(JSON.stringify({ ...node, node_id: "__proto__" }))), false);
});
