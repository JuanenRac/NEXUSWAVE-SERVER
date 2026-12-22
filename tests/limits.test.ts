// NEXUSWAVE-SERVER - limits of the contract: statuses per route, typed errors, sizes and bounds. No network beyond loopback.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import assert from "node:assert/strict";
import { once } from "node:events";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { createApp } from "../src/app";
import { loadConfig } from "../src/config";
import { CHANNELS, parseEnvelope } from "../src/contracts";
import { NodeRegistry } from "../src/registry";

const token = "test-token-with-enough-characters";
const message = { schema_version: "0.0.1", msg_type: "state.heartbeat", msg_id: "1", timestamp_ms: 1, source: "mpx-1", payload: {} };
const here = (relative: string): string => fileURLToPath(new URL(relative, import.meta.url));

interface Reply {
  status: number;
  type: string;
  body: unknown;
}

/** Runs one request against a fresh app on loopback and closes it. */
async function call(
  configured: string | null,
  method: string,
  path: string,
  options: { authorization?: string; body?: string; registry?: NodeRegistry } = {},
): Promise<Reply> {
  const server = createApp(options.registry ?? new NodeRegistry(), configured).listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (options.authorization !== undefined) headers.authorization = options.authorization;
    const response = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}${path}`, { method, headers, body: options.body });
    const text = await response.text();
    let body: unknown = text;
    try {
      body = JSON.parse(text);
    } catch {
      // not JSON: keep the text
    }
    return { status: response.status, type: response.headers.get("content-type") ?? "", body };
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

test("without a read token each read route answers 200 with JSON, and only the liveness route declares no other answer", async () => {
  const contract = JSON.parse(readFileSync(here("../docs/contract/nexuswave-server.openapi.json"), "utf8")) as {
    paths: Record<string, { get?: { responses: Record<string, unknown> } }>;
  };
  for (const path of ["/healthz", "/api/v1/info", "/api/v1/nodes", "/api/v1/chain"]) {
    const declared = path === "/healthz" ? ["200"] : ["200", "401", "429"];
    assert.deepEqual(Object.keys(contract.paths[path].get?.responses ?? {}), declared, path);
    const reply = await call(token, "GET", path);
    assert.equal(reply.status, 200, path);
    assert.match(reply.type, /^application\/json/, path);
  }
});

test("a method the route does not have, and a path that does not exist, are 404 and never reach the registry", async () => {
  const registry = new NodeRegistry();
  assert.equal((await call(token, "POST", "/healthz", { registry, body: "{}" })).status, 404);
  assert.equal((await call(token, "GET", "/api/v1/messages", { registry })).status, 404);
  assert.equal((await call(token, "DELETE", "/api/v1/nodes", { registry })).status, 404);
  assert.equal((await call(token, "GET", "/api/v2/nodes", { registry })).status, 404);
  assert.deepEqual(registry.list(Date.now()), []);
});

test("the message route answers each error with its typed code", async () => {
  const send = (configured: string | null, authorization: string, body: unknown) =>
    call(configured, "POST", "/api/v1/messages", { authorization, body: JSON.stringify(body) });
  assert.deepEqual((await send(null, "", message)).body, { error: "ingest_disabled" });
  assert.equal((await send(null, `Bearer ${token}`, message)).status, 503);
  assert.deepEqual((await send(token, "", message)).body, { error: "unauthorized" });
  assert.deepEqual((await send(token, `Bearer ${token}x`, message)).body, { error: "unauthorized" });
  assert.deepEqual((await send(token, token, message)).body, { error: "unauthorized" });
  assert.deepEqual((await send(token, `Bearer ${token}`, { ...message, source: "Bad/Name" })).body, { error: "rejected" });
  const accepted = await send(token, `Bearer ${token}`, { ...message, msg_id: "abc" });
  assert.equal(accepted.status, 202);
  assert.deepEqual(accepted.body, { accepted: "abc" });
});

test("a body over 64 KiB is refused with 413 and a body that is not JSON with 400, and neither registers a node", async () => {
  const registry = new NodeRegistry();
  const authorization = `Bearer ${token}`;
  const big = JSON.stringify({ ...message, payload: { filler: "x".repeat(70 * 1024) } });
  const tooBig = await call(token, "POST", "/api/v1/messages", { authorization, body: big, registry });
  assert.equal(tooBig.status, 413);
  assert.deepEqual(tooBig.body, { error: "payload_too_large" });
  const notJson = await call(token, "POST", "/api/v1/messages", { authorization, body: "{not json", registry });
  assert.equal(notJson.status, 400);
  assert.deepEqual(notJson.body, { error: "invalid_json" });
  assert.deepEqual(registry.list(Date.now()), []);
  const small = JSON.stringify({ ...message, payload: { filler: "x".repeat(60 * 1024) } });
  assert.equal((await call(token, "POST", "/api/v1/messages", { authorization, body: small, registry })).status, 202);
});

test("a JSON value that is not an object is rejected with 400", async () => {
  for (const body of ["null", "[]", "1", '"text"']) {
    const reply = await call(token, "POST", "/api/v1/messages", { authorization: `Bearer ${token}`, body });
    assert.equal(reply.status, 400, body);
  }
});

test("a node is accepted up to the limit and a new one after it is refused, while a known one is still updated", async () => {
  const registry = new NodeRegistry(30_000, 3);
  const make = (source: string) => ({ ...message, source });
  for (const source of ["a1", "a2", "a3"]) assert.ok(parseEnvelope(make(source)) && registry.record(make(source) as never, 1000));
  assert.equal(registry.record(make("a4") as never, 1000), false);
  assert.equal(registry.record(make("a2") as never, 2000), true);
  assert.deepEqual(registry.list(2000).map((node) => node.node_id), ["a1", "a2", "a3"]);
  const authorization = `Bearer ${token}`;
  const full = new NodeRegistry(30_000, 1);
  assert.equal((await call(token, "POST", "/api/v1/messages", { authorization, body: JSON.stringify(make("b1")), registry: full })).status, 202);
  const refused = await call(token, "POST", "/api/v1/messages", { authorization, body: JSON.stringify(make("b2")), registry: full });
  assert.equal(refused.status, 400);
  assert.deepEqual(refused.body, { error: "rejected" });
});

test("the default registry limit is 256 nodes", () => {
  const registry = new NodeRegistry();
  for (let index = 0; index < 256; index += 1) assert.ok(registry.record({ ...message, source: `n${index}` } as never, 0), `n${index}`);
  assert.equal(registry.record({ ...message, source: "n256" } as never, 0), false);
  assert.equal(registry.list(0).length, 256);
});

test("a node is online exactly up to 30 s after its last message", () => {
  const registry = new NodeRegistry();
  registry.record(message as never, 1000);
  assert.equal(registry.list(31_000)[0].online, true);
  assert.equal(registry.list(31_001)[0].online, false);
  assert.equal(registry.list(1000)[0].last_message, "state.heartbeat");
});

test("the envelope accepts each channel of the contract and the limits of its fields", () => {
  assert.equal(CHANNELS.length, 12);
  for (const channel of CHANNELS) assert.ok(parseEnvelope({ ...message, msg_type: channel }), channel);
  const id = (length: number) => `a${"b".repeat(length - 1)}`;
  assert.ok(parseEnvelope({ ...message, source: id(63) }));
  assert.equal(parseEnvelope({ ...message, source: id(64) }), null);
  for (const source of ["", "-a", "A", "a_b", "a b", "ä", 1, null]) assert.equal(parseEnvelope({ ...message, source }), null, String(source));
  assert.ok(parseEnvelope({ ...message, timestamp_ms: 0 }));
  for (const timestamp_ms of [-1, 1.5, "1", null, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.equal(parseEnvelope({ ...message, timestamp_ms }), null, String(timestamp_ms));
  }
  for (const schema_version of ["0.0.2", "0.0", "", 1, null]) assert.equal(parseEnvelope({ ...message, schema_version }), null, String(schema_version));
  for (const payload of [null, [], "x", 1]) assert.equal(parseEnvelope({ ...message, payload }), null, String(payload));
  for (const msg_id of [1, null, undefined]) assert.equal(parseEnvelope({ ...message, msg_id }), null, String(msg_id));
  for (const field of ["schema_version", "msg_type", "msg_id", "timestamp_ms", "source", "payload"]) {
    const { [field]: _removed, ...rest } = message as Record<string, unknown>;
    assert.equal(parseEnvelope(rest), null, field);
  }
});

test("the envelope follows the schema on the optional fields and on extra keys", () => {
  assert.ok(parseEnvelope({ ...message, destination: "node-b", correlation_id: "c1", expires_ms: 0, result: "ack" }));
  for (const result of ["ack", "nack", "done", "failed"]) assert.ok(parseEnvelope({ ...message, result }), result);
  for (const result of ["ok", "", 1, null]) assert.equal(parseEnvelope({ ...message, result }), null, String(result));
  for (const destination of ["", "A", "a_b", "a\n", 1, null]) assert.equal(parseEnvelope({ ...message, destination }), null, String(destination));
  for (const correlation_id of [1, null, {}]) assert.equal(parseEnvelope({ ...message, correlation_id }), null, String(correlation_id));
  for (const expires_ms of [-1, 1.5, "1", null]) assert.equal(parseEnvelope({ ...message, expires_ms }), null, String(expires_ms));
  assert.equal(parseEnvelope({ ...message, extra: 1 }), null);
  assert.equal(parseEnvelope({ ...message, source: "a\n" }), null);
});

test("the settings keep their bounds", () => {
  assert.equal(loadConfig({ NEXUSWAVE_PORT: "1" }).port, 1);
  assert.equal(loadConfig({ NEXUSWAVE_PORT: "65535" }).port, 65535);
  for (const port of ["0", "65536", "-1", "1.5", "abc"]) assert.throws(() => loadConfig({ NEXUSWAVE_PORT: port }), /NEXUSWAVE_PORT/, port);
  assert.equal(loadConfig({ NEXUSWAVE_INGEST_TOKEN: "x".repeat(24) }).ingestToken, "x".repeat(24));
  assert.throws(() => loadConfig({ NEXUSWAVE_INGEST_TOKEN: "x".repeat(23) }), /24 characters/);
  assert.equal(loadConfig({}).ingestToken, null);
  assert.equal(loadConfig({ NEXUSWAVE_CHAIN_STALE_MS: "1000" }).chainStaleMs, 1000);
  assert.equal(loadConfig({ NEXUSWAVE_CHAIN_STALE_MS: "3600000" }).chainStaleMs, 3_600_000);
  for (const value of ["999", "3600001", "1500.5", "x"]) assert.throws(() => loadConfig({ NEXUSWAVE_CHAIN_STALE_MS: value }), /CHAIN_STALE_MS/, value);
  assert.equal(loadConfig({}).chainStaleMs, 10_000);
});

test("only loopback is accepted as host unless open reading is asked for on purpose", () => {
  for (const host of ["127.0.0.1", "::1", "localhost"]) assert.equal(loadConfig({ NEXUSWAVE_HOST: host }).host, host);
  for (const host of ["0.0.0.0", "192.168.0.5", "example.org"]) {
    assert.throws(() => loadConfig({ NEXUSWAVE_HOST: host }), /NEXUSWAVE_ALLOW_OPEN_READ/, host);
    assert.throws(() => loadConfig({ NEXUSWAVE_HOST: host, NEXUSWAVE_ALLOW_OPEN_READ: "true" }), /NEXUSWAVE_ALLOW_OPEN_READ/, host);
    assert.equal(loadConfig({ NEXUSWAVE_HOST: host, NEXUSWAVE_ALLOW_OPEN_READ: "1" }).host, host);
  }
});

test("the contract copy folder holds exactly the files its record lists", () => {
  const record = JSON.parse(readFileSync(here("../docs/contract/SOURCE.json"), "utf8")) as { sha256: Record<string, string> };
  const files = readdirSync(here("../docs/contract")).filter((name) => name !== "SOURCE.json").sort();
  assert.deepEqual(files, Object.keys(record.sha256).sort());
  for (const digest of Object.values(record.sha256)) assert.match(digest, /^[0-9a-f]{64}$/);
});
