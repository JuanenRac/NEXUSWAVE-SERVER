// NEXUSWAVE-SERVER - failed attempts, settings of the protection, message bytes and the event socket. Loopback only.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { test } from "node:test";
import type { AddressInfo } from "node:net";
import { WebSocket } from "ws";
import { createApp } from "../src/app";
import { loadConfig } from "../src/config";
import { MESSAGE_MAX_BYTES, readEnvelope } from "../src/contracts";
import { attachEvents, mayReadEvents } from "../src/events";
import { FailureLimiter } from "../src/limiter";
import { NodeRegistry } from "../src/registry";

const token = "test-token-with-enough-characters";
const message = { schema_version: "0.0.1", msg_type: "state.heartbeat", msg_id: "1", timestamp_ms: 1, source: "mpx-1", payload: {} };

async function withApp(limiter: FailureLimiter, run: (send: (authorization: string, body?: string, type?: string) => Promise<Response>) => Promise<void>) {
  const server = createApp(new NodeRegistry(), token, undefined, undefined, limiter).listen(0, "127.0.0.1");
  await once(server, "listening");
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/messages`;
  try {
    await run((authorization, body = JSON.stringify(message), type = "application/json") =>
      fetch(url, { method: "POST", headers: { authorization, "content-type": type }, body }),
    );
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

test("after the failed attempts of the limit the address gets 429, with a right token too, until the window ends", async () => {
  let now = 0;
  await withApp(new FailureLimiter(3, 60_000, () => now), async (send) => {
    for (let index = 0; index < 3; index += 1) assert.equal((await send("Bearer wrong")).status, 401);
    now = 15_000;
    const refused = await send(`Bearer ${token}`);
    assert.equal(refused.status, 429);
    assert.equal(refused.headers.get("retry-after"), "45");
    assert.deepEqual(await refused.json(), { error: "too_many_attempts" });
    now = 60_000;
    assert.equal((await send(`Bearer ${token}`)).status, 202);
  });
});

test("a success does not clear the count, and a limit of 0 switches the protection off", async () => {
  await withApp(new FailureLimiter(2, 60_000, () => 0), async (send) => {
    assert.equal((await send("Bearer wrong")).status, 401);
    assert.equal((await send(`Bearer ${token}`)).status, 202);
    assert.equal((await send("Bearer wrong")).status, 401);
    assert.equal((await send(`Bearer ${token}`)).status, 429);
  });
  await withApp(new FailureLimiter(0), async (send) => {
    for (let index = 0; index < 30; index += 1) assert.equal((await send("Bearer wrong")).status, 401);
    assert.equal((await send(`Bearer ${token}`)).status, 202);
  });
});

test("each client has its own count and the table is bounded", () => {
  const limiter = new FailureLimiter(1, 1000, () => 0, 2);
  limiter.fail("a");
  limiter.fail("b");
  assert.equal(limiter.retryAfterMs("a"), 1000);
  assert.equal(limiter.retryAfterMs("c"), 0);
  limiter.fail("c");
  assert.equal(limiter.retryAfterMs("a"), 0);
  assert.equal(limiter.retryAfterMs("b"), 1000);
  assert.equal(limiter.retryAfterMs("c"), 1000);
});

test("without the token nothing of the body is read: a large or broken body is 401", async () => {
  await withApp(new FailureLimiter(), async (send) => {
    assert.equal((await send("Bearer wrong", "x".repeat(70 * 1024))).status, 401);
    assert.equal((await send("", "{not json")).status, 401);
  });
});

test("a body the parser cannot decode is answered with a typed code and no stack trace", async () => {
  await withApp(new FailureLimiter(), async (send) => {
    const reply = await send(`Bearer ${token}`, "{}", "application/json; charset=klingon");
    assert.equal(reply.status, 400);
    assert.deepEqual(await reply.json(), { error: "rejected" });
  });
});

test("the settings of the protection have defaults and bounds, and a blank token is refused", () => {
  const defaults = loadConfig({});
  assert.deepEqual([defaults.authMaxFailures, defaults.authWindowMs, defaults.eventsMaxClients], [10, 60_000, 64]);
  assert.equal(loadConfig({ NEXUSWAVE_AUTH_MAX_FAILURES: "0" }).authMaxFailures, 0);
  for (const [name, value] of [
    ["NEXUSWAVE_AUTH_MAX_FAILURES", "1001"],
    ["NEXUSWAVE_AUTH_WINDOW_MS", "999"],
    ["NEXUSWAVE_EVENTS_MAX_CLIENTS", "0"],
    ["NEXUSWAVE_EVENTS_MAX_CLIENTS", "x"],
  ]) {
    assert.throws(() => loadConfig({ [name]: value }), new RegExp(name), `${name}=${value}`);
  }
  for (const value of [" ", " ".repeat(30), `${"x".repeat(30)} `, `x y${"z".repeat(30)}`, "\u00f1".repeat(30)]) {
    assert.throws(() => loadConfig({ NEXUSWAVE_INGEST_TOKEN: value }), /without blanks/, JSON.stringify(value));
  }
  assert.equal(loadConfig({ NEXUSWAVE_INGEST_TOKEN: "" }).ingestToken, null);
});

test("a message from the broker is bounded like one over HTTP", () => {
  const bytes = (text: string) => Buffer.from(text, "utf8");
  assert.equal(readEnvelope(bytes(JSON.stringify(message)))?.source, "mpx-1");
  assert.equal(readEnvelope(bytes("{not json")), null);
  assert.equal(readEnvelope(bytes(JSON.stringify(message).padEnd(MESSAGE_MAX_BYTES + 1, " "))), null);
  assert.ok(readEnvelope(bytes(JSON.stringify(message).padEnd(MESSAGE_MAX_BYTES, " "))));
});

test("only the same host or no origin may read the events; an origin that is not an address is refused", () => {
  assert.equal(mayReadEvents("/api/v1/events", undefined, "127.0.0.1:1"), true);
  assert.equal(mayReadEvents("/api/v1/events", "http://127.0.0.1:1", "127.0.0.1:1"), true);
  for (const origin of ["null", "", "garbage", "file://", "http://other:1"]) {
    assert.equal(mayReadEvents("/api/v1/events", origin, "127.0.0.1:1"), false, origin);
  }
  assert.equal(mayReadEvents("/other", undefined, "127.0.0.1:1"), false);
});

test("the event socket survives a null origin, an oversized frame and more clients than allowed", async () => {
  const server = createServer();
  attachEvents(server, () => "state", 1);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const url = `ws://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/events`;
  const open = async (options?: { origin: string }): Promise<WebSocket> => {
    const client = new WebSocket(url, options);
    await once(client, "message");
    return client;
  };
  const refused = async (options?: { origin: string }): Promise<void> => {
    const client = new WebSocket(url, options);
    client.on("error", () => {});
    await new Promise<void>((resolve) => client.on("close", () => resolve()));
  };
  try {
    await refused({ origin: "null" });
    const first = await open();
    await refused();
    const closed = once(first, "close");
    first.send("x".repeat(4096));
    assert.equal((await closed)[0], 1009);
    (await open()).close();
  } finally {
    server.closeAllConnections();
    server.close();
  }
});
