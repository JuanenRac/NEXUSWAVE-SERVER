// NEXUSWAVE-SERVER - tests of the contract, the settings and the routes.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import type { AddressInfo } from "node:net";
import { createApp } from "../src/app";
import { loadConfig } from "../src/config";
import { parseEnvelope } from "../src/contracts";
import { NodeRegistry } from "../src/registry";

const message = { schema_version: "0.0.1", msg_type: "state.heartbeat", msg_id: "1", timestamp_ms: 1, source: "mpx-1", payload: {} };

test("the envelope is checked", () => {
  assert.ok(parseEnvelope(message));
  assert.equal(parseEnvelope({ ...message, source: "Bad/Name" }), null);
  assert.equal(parseEnvelope({ ...message, msg_type: "other" }), null);
});

test("unsafe settings are refused", () => {
  assert.equal(loadConfig({}).host, "127.0.0.1");
  assert.throws(() => loadConfig({ NEXUSWAVE_HOST: "0.0.0.0" }));
  assert.throws(() => loadConfig({ NEXUSWAVE_INGEST_TOKEN: "short" }));
});

test("a node appears after an authenticated message", async () => {
  const token = "test-token-with-enough-characters";
  const server = createApp(new NodeRegistry(), token).listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const post = (authorization: string) =>
    fetch(`${base}/api/v1/messages`, { method: "POST", headers: { "content-type": "application/json", authorization }, body: JSON.stringify(message) });
  assert.equal((await post("Bearer wrong")).status, 401);
  assert.equal((await post(`Bearer ${token}`)).status, 202);
  const body = (await (await fetch(`${base}/api/v1/nodes`)).json()) as { nodes: { node_id: string }[] };
  assert.deepEqual(body.nodes.map((node) => node.node_id), ["mpx-1"]);
  server.closeAllConnections();
  server.close();
});
