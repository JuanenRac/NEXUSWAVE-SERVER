// NEXUSWAVE-SERVER - the optional read login, on the routes and the event socket, and chain statuses dated ahead. Loopback only.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import assert from "node:assert/strict";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { WebSocket } from "ws";
import { ReadGuard } from "../src/access";
import { createApp } from "../src/app";
import { CHAIN_MAX_SKEW_MS, ChainFeed } from "../src/chain";
import { loadConfig } from "../src/config";
import { attachEvents } from "../src/events";
import { FailureLimiter } from "../src/limiter";
import { NodeRegistry } from "../src/registry";

const readToken = "read-token-with-enough-characters";
const ingestToken = "test-token-with-enough-characters";
const READS = ["/api/v1/info", "/api/v1/nodes", "/api/v1/chain"];

async function withServer(reads: ReadGuard, run: (base: string) => Promise<void>): Promise<void> {
  const server = createApp(new NodeRegistry(), ingestToken, undefined, undefined, new FailureLimiter(), reads).listen(0, "127.0.0.1");
  attachEvents(server, () => "state", 4, reads);
  await once(server, "listening");
  try {
    await run(`127.0.0.1:${(server.address() as AddressInfo).port}`);
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

const get = (base: string, path: string, authorization?: string): Promise<Response> =>
  fetch(`http://${base}${path}`, authorization === undefined ? {} : { headers: { authorization } });

test("without a read token every read is open", async () => {
  await withServer(new ReadGuard(), async (base) => {
    for (const path of ["/healthz", ...READS]) assert.equal((await get(base, path)).status, 200, path);
  });
});

test("with a read token the reads need it and the liveness route does not", async () => {
  await withServer(new ReadGuard(readToken), async (base) => {
    assert.equal((await get(base, "/healthz")).status, 200);
    for (const path of READS) {
      for (const authorization of [undefined, `Bearer ${ingestToken}`, `bearer ${readToken}`]) {
        const refused = await get(base, path, authorization);
        assert.equal(refused.status, 401, `${path} ${authorization}`);
        assert.deepEqual(await refused.json(), { error: "unauthorized" });
      }
      assert.equal((await get(base, path, `Bearer ${readToken}`)).status, 200, path);
    }
  });
});

test("wrong read tokens lead to 429, requests without the header do not count and the ingest is not locked", async () => {
  await withServer(new ReadGuard(readToken, new FailureLimiter(2, 60_000, () => 0)), async (base) => {
    for (let index = 0; index < 5; index += 1) assert.equal((await get(base, "/api/v1/nodes")).status, 401);
    assert.equal((await get(base, "/api/v1/nodes", "Bearer wrong")).status, 401);
    assert.equal((await get(base, "/api/v1/nodes", "Bearer wrong")).status, 401);
    const refused = await get(base, "/api/v1/chain", `Bearer ${readToken}`);
    assert.equal(refused.status, 429);
    assert.equal(refused.headers.get("retry-after"), "60");
    assert.deepEqual(await refused.json(), { error: "too_many_attempts" });
    const sent = await fetch(`http://${base}/api/v1/messages`, {
      method: "POST",
      headers: { authorization: `Bearer ${ingestToken}`, "content-type": "application/json" },
      body: JSON.stringify({ schema_version: "0.0.1", msg_type: "state.heartbeat", msg_id: "1", timestamp_ms: 1, source: "mpx-1", payload: {} }),
    });
    assert.equal(sent.status, 202);
  });
});

test("the event socket asks for the same token", async () => {
  await withServer(new ReadGuard(readToken), async (base) => {
    const url = `ws://${base}/api/v1/events`;
    for (const headers of [{}, { authorization: "Bearer wrong" }]) {
      const client = new WebSocket(url, { headers });
      client.on("error", () => {});
      let received = false;
      client.on("message", () => (received = true));
      await new Promise<void>((resolve) => client.on("close", () => resolve()));
      assert.equal(received, false);
    }
    const client = new WebSocket(url, { headers: { authorization: `Bearer ${readToken}` } });
    assert.equal(String((await once(client, "message"))[0]), "state");
    client.close();
  });
});

test("the contract declares the optional login and its answers on the read routes, and none on the liveness route", () => {
  const path = fileURLToPath(new URL("../docs/contract/nexuswave-server.openapi.json", import.meta.url));
  const contract = JSON.parse(readFileSync(path, "utf8")) as {
    paths: Record<string, { get?: { security?: unknown; responses: Record<string, unknown> } }>;
  };
  for (const route of READS) {
    assert.deepEqual(Object.keys(contract.paths[route].get!.responses).sort(), ["200", "401", "429"], route);
    assert.deepEqual(contract.paths[route].get!.security, [{}, { readToken: [] }, { session: [] }], route);
  }
  assert.deepEqual(Object.keys(contract.paths["/healthz"].get!.responses), ["200"]);
  assert.equal(contract.paths["/healthz"].get!.security, undefined);
});

test("the read token is bounded, differs from the ingest token and allows listening beyond loopback", () => {
  assert.equal(loadConfig({}).readToken, null);
  assert.equal(loadConfig({ NEXUSWAVE_READ_TOKEN: "" }).readToken, null);
  assert.equal(loadConfig({ NEXUSWAVE_HOST: "0.0.0.0", NEXUSWAVE_READ_TOKEN: readToken }).readToken, readToken);
  for (const value of ["short", `${"x".repeat(30)} `, "\u00f1".repeat(30)]) {
    assert.throws(() => loadConfig({ NEXUSWAVE_READ_TOKEN: value }), /NEXUSWAVE_READ_TOKEN/);
  }
  assert.throws(() => loadConfig({ NEXUSWAVE_READ_TOKEN: ingestToken, NEXUSWAVE_INGEST_TOKEN: ingestToken }), /differ/);
});

const NOW = 1_700_000_000_000;
const status = (updatedMs: number, level = -12): Uint8Array =>
  Buffer.from(
    JSON.stringify({
      node_id: "a",
      level_dbfs: level,
      clock_drift_ppm: 0,
      rtp: { received: 1, lost: 0, reordered: 0 },
      peak_limiter: { enabled: false, active: false },
      rds: { pi: "C0DE", ps: "" },
      updated_ms: updatedMs,
    }),
  );
const topic = "nexuswave/a/chain";

test("a status dated too far ahead is refused and does not block the honest ones that follow", () => {
  const feed = new ChainFeed();
  assert.equal(feed.handle(topic, status(NOW + CHAIN_MAX_SKEW_MS + 1), NOW), false);
  assert.equal(feed.handle(topic, status(Number.MAX_SAFE_INTEGER), NOW), false);
  assert.equal(feed.source(NOW).nodes.length, 0);
  assert.equal(feed.handle(topic, status(NOW), NOW), true);
  assert.equal(feed.handle(topic, status(NOW + 3_600_000), NOW), false);
  assert.equal(feed.source(NOW).nodes[0].updated_ms, NOW);
});

test("a status ahead within the margin is kept with the time of arrival and expires", () => {
  const feed = new ChainFeed(10_000, 5000);
  assert.equal(feed.handle(topic, status(NOW + 5000), NOW), true);
  assert.equal(feed.source(NOW).nodes[0].updated_ms, NOW);
  assert.equal(feed.source(NOW + 10_000).nodes.length, 1);
  assert.equal(feed.source(NOW + 10_001).nodes.length, 0);
  // The order of the messages of a node follows its own clock.
  assert.equal(feed.handle(topic, status(NOW + 4000, -3), NOW), false);
  assert.equal(feed.handle(topic, status(NOW + 6000, -4), NOW + 1000), true);
  assert.equal(feed.source(NOW + 1000).nodes[0].level_dbfs, -4);
});

test("a clock of the server set back does not leave a status that never expires", () => {
  const feed = new ChainFeed(10_000, 5000);
  feed.handle(topic, status(NOW), NOW);
  const back = NOW - 3_600_000;
  assert.equal(feed.source(back).nodes.length, 0);
  assert.equal(feed.handle(topic, status(back, -5), back), true);
  assert.equal(feed.source(back).nodes[0].level_dbfs, -5);
});

test("the margin is a setting with bounds", () => {
  assert.equal(loadConfig({}).chainMaxSkewMs, CHAIN_MAX_SKEW_MS);
  assert.equal(loadConfig({ NEXUSWAVE_CHAIN_MAX_SKEW_MS: "0" }).chainMaxSkewMs, 0);
  for (const value of ["3600001", "-1", "x"]) {
    assert.throws(() => loadConfig({ NEXUSWAVE_CHAIN_MAX_SKEW_MS: value }), /NEXUSWAVE_CHAIN_MAX_SKEW_MS/, value);
  }
  const feed = new ChainFeed(10_000, 0);
  assert.equal(feed.handle(topic, status(NOW + 1), NOW), false);
  assert.equal(feed.handle(topic, status(NOW), NOW), true);
});
