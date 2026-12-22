// NEXUSWAVE-SERVER - the routes the app really registers match the documented ones.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { createApp } from "../src/app";
import { FailureLimiter } from "../src/limiter";
import { NodeRegistry } from "../src/registry";

interface Layer {
  route?: { path: string; methods: Record<string, boolean> };
}

const here = (relative: string): string => fileURLToPath(new URL(relative, import.meta.url));
const token = "test-token-with-enough-characters";
const message = { schema_version: "0.0.1", msg_type: "state.heartbeat", msg_id: "1", timestamp_ms: 1, source: "mpx-1", payload: {} };

/** "METHOD /path" for every route the express app has registered. */
function registeredRoutes(): string[] {
  const stack = (createApp(new NodeRegistry(), token) as unknown as { router: { stack: Layer[] } }).router.stack;
  const found: string[] = [];
  for (const layer of stack) {
    if (layer.route === undefined) continue;
    for (const method of Object.keys(layer.route.methods)) found.push(`${method.toUpperCase()} ${layer.route.path.replace(/:(\w+)/g, "{$1}")}`);
  }
  return found.sort();
}

/** "METHOD /path" for every HTTP row of docs/ROUTES.md (the WebSocket row is served outside the express app). */
function documentedRoutes(): string[] {
  const rows = readFileSync(here("../docs/ROUTES.md"), "utf8").split(/\r?\n/);
  const found: string[] = [];
  for (const row of rows) {
    const cells = row.split("|").map((cell) => cell.trim());
    if (cells.length < 3 || !/^(GET|POST|PUT|PATCH|DELETE)$/.test(cells[1])) continue;
    found.push(`${cells[1]} ${cells[2].replace(/`/g, "")}`);
  }
  return found.sort();
}

const contractPath = here("../docs/contract/nexuswave-server.openapi.json");
const recordPath = here("../docs/contract/SOURCE.json");

test("the copy of the OpenAPI contract is the one recorded, so nobody edited it here", () => {
  assert.ok(existsSync(contractPath), "docs/contract holds no copy of the contract; run tools/sync_contracts.py");
  const text = readFileSync(contractPath, "utf8").replace(/\r\n/g, "\n");
  const record = JSON.parse(readFileSync(recordPath, "utf8")) as { source: string; sha256: Record<string, string> };
  assert.equal(record.source, "NEXUSWAVE-API");
  assert.equal(createHash("sha256").update(text, "utf8").digest("hex"), record.sha256["nexuswave-server.openapi.json"]);
});

test("the registered routes are exactly the ones in docs/ROUTES.md", () => {
  const registered = registeredRoutes();
  assert.ok(registered.length > 0, "the router has no routes");
  assert.deepEqual(registered, documentedRoutes());
});

test("the registered routes are exactly the paths of the OpenAPI contract", () => {
  const contract = JSON.parse(readFileSync(contractPath, "utf8")) as { paths: Record<string, Record<string, unknown>> };
  const declared: string[] = [];
  for (const [path, methods] of Object.entries(contract.paths)) {
    for (const method of Object.keys(methods)) declared.push(`${method.toUpperCase()} ${path}`);
  }
  assert.deepEqual(registeredRoutes(), declared.sort());
});

test("every status the message route answers is declared in the OpenAPI contract", async () => {
  const contract = JSON.parse(readFileSync(contractPath, "utf8")) as {
    paths: Record<string, { post: { responses: Record<string, unknown> } }>;
  };
  const declared = Object.keys(contract.paths["/api/v1/messages"].post.responses).sort();
  const seen = new Set<string>();
  const probe = async (configured: string | null, authorization: string, body: unknown, limiter?: FailureLimiter): Promise<void> => {
    if (limiter !== undefined) limiter.fail("127.0.0.1");
    const server = createApp(new NodeRegistry(), configured, undefined, undefined, limiter).listen(0, "127.0.0.1");
    await once(server, "listening");
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/messages`;
    const response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", authorization },
      body: JSON.stringify(body),
    });
    seen.add(String(response.status));
    server.closeAllConnections();
    server.close();
  };
  await probe(null, "", message);
  await probe(token, "Bearer wrong", message);
  await probe(token, `Bearer ${token}`, { ...message, source: "Bad/Name" });
  await probe(token, `Bearer ${token}`, message);
  await probe(token, `Bearer ${token}`, { ...message, payload: { filler: "x".repeat(70 * 1024) } });
  await probe(token, "Bearer wrong", message, new FailureLimiter(1));
  assert.deepEqual([...seen].sort(), declared);
});
