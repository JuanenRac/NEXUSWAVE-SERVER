// NEXUSWAVE-SERVER - regressions of the protections: one count of wrong administration credentials, sessions per account,
// event sockets whose login ended, security headers and the check of Host. Loopback only.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer, request, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { WebSocket } from "ws";
import { hostAllowed, ReadGuard } from "../src/access";
import { Sessions } from "../src/accounts/sessions";
import { createApp, type Protection } from "../src/app";
import { checkedHost, loadConfig } from "../src/config";
import { attachEvents } from "../src/events";
import { FailureLimiter } from "../src/limiter";
import { NodeRegistry } from "../src/registry";

const ADMIN = "a".repeat(32);

async function listening(server: Server): Promise<number> {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return (server.address() as AddressInfo).port;
}

const stop = (server: Server): void => {
  server.closeAllConnections();
  server.close();
};

/** A request with the Host given, which fetch does not let choose. */
const get = (port: number, path: string, headers: Record<string, string> = {}) =>
  new Promise<{ status: number; headers: Record<string, unknown> }>((resolve, reject) => {
    const outgoing = request({ host: "127.0.0.1", port, path, headers }, (response) => {
      response.resume();
      response.on("end", () => resolve({ status: response.statusCode ?? 0, headers: response.headers }));
    });
    outgoing.on("error", reject);
    outgoing.end();
  });

const app = (limiter: FailureLimiter, protection?: Protection) =>
  createApp(new NodeRegistry(), null, undefined, undefined, undefined, undefined, { adminToken: ADMIN, backend: null, limiter },
    undefined, undefined, undefined, undefined, undefined, undefined, protection);

test("wrong administration credentials count together on every route, with the configured limit", async () => {
  const server = createServer(app(new FailureLimiter(3, 60_000, () => 0)));
  const port = await listening(server);
  try {
    const wrong = { authorization: "Bearer wrong" };
    for (const path of ["/api/v1/audit", "/api/v1/system", "/api/v1/commands"]) assert.equal((await get(port, path, wrong)).status, 401, path);
    for (const path of ["/api/v1/users", "/api/v1/system/logs", "/api/v1/commands", "/api/v1/update"]) {
      assert.equal((await get(port, path, { authorization: `Bearer ${ADMIN}` })).status, 429, path);
    }
  } finally {
    stop(server);
  }
});

test("an account that keeps signing in ends its own sessions, not those of others", () => {
  let now = 0;
  const sessions = new Sessions(1000, 10_000, () => now, 3);
  const admin = sessions.create("admin");
  const first = sessions.create("observer");
  const rest = Array.from({ length: 300 }, () => sessions.create("observer"));
  assert.equal(sessions.who(admin), "admin");
  assert.equal(sessions.who(first), null);
  assert.deepEqual(rest.slice(-4).map((token) => sessions.who(token)), [null, "observer", "observer", "observer"]);
  // Looking without using does not push the idle time on.
  now = 900;
  assert.equal(sessions.who(admin, false), "admin");
  now = 1000;
  assert.equal(sessions.who(admin), null);
  const unlimited = new Sessions(1000, 10_000, () => 0, 0);
  const kept = unlimited.create("observer");
  for (let index = 0; index < 40; index += 1) unlimited.create("observer");
  assert.equal(unlimited.who(kept), "observer");
});

for (const recheck of [true, false]) {
  test(`an event socket whose session ended ${recheck ? "is closed and gets nothing more" : "stays with the recheck off"}`, async () => {
    const sessions = new Sessions();
    const token = sessions.create("observer");
    const reads = new ReadGuard(null, new FailureLimiter(), (header, use) => sessions.who(header?.slice(7) ?? "", use) !== null, true);
    const server = createServer();
    const broadcast = attachEvents(server, () => "state", 4, reads, { recheck });
    const port = await listening(server);
    try {
      const client = new WebSocket(`ws://127.0.0.1:${port}/api/v1/events`, { headers: { authorization: `Bearer ${token}` } });
      let received = 0;
      client.on("message", () => (received += 1));
      await once(client, "message");
      sessions.end(token);
      const next = recheck ? once(client, "close") : once(client, "message");
      broadcast();
      const [first] = await next;
      if (recheck) assert.deepEqual([first, received], [1008, 1]);
      else assert.equal(received, 2);
      client.terminate();
    } finally {
      stop(server);
    }
  });
}

test("every answer of the API has the security headers, unless they are switched off", async () => {
  for (const headers of [true, false]) {
    const server = createServer(app(new FailureLimiter(), { headers }));
    const port = await listening(server);
    try {
      for (const path of ["/healthz", "/api/v1/nodes", "/api/v1/system", "/nothing"]) {
        const reply = await get(port, path);
        if (path === "/nothing") continue; // the final 404 of the framework sets its own
        assert.equal(reply.headers["x-content-type-options"], headers ? "nosniff" : undefined, path);
        assert.equal(reply.headers["content-security-policy"], headers ? "default-src 'none'; frame-ancestors 'none'" : undefined, path);
      }
    } finally {
      stop(server);
    }
  }
});

test("a Host that names another site is refused while reading is open on loopback", async () => {
  const server = createServer(app(new FailureLimiter(), { ownHost: "127.0.0.1" }));
  attachEvents(server, () => "state", 4, new ReadGuard(), { ownHost: "127.0.0.1" });
  const port = await listening(server);
  try {
    assert.equal((await get(port, "/api/v1/nodes", { host: "rebound.example:80" })).status, 421);
    assert.equal((await get(port, "/healthz", { host: "rebound.example" })).status, 200);
    for (const host of [`127.0.0.1:${port}`, "localhost", "[::1]:18190", "192.168.1.20", "studio.localhost"]) {
      assert.equal((await get(port, "/api/v1/nodes", { host })).status, 200, host);
    }
    const foreign = new WebSocket(`ws://127.0.0.1:${port}/api/v1/events`, { headers: { host: "rebound.example" } });
    foreign.on("error", () => {});
    await new Promise<void>((resolve) => foreign.on("close", () => resolve()));
  } finally {
    stop(server);
  }
  assert.equal(hostAllowed("bad host", "127.0.0.1"), false);
});

test("the switches of the protections: on by default, 0 off, anything else refused", () => {
  const defaults = loadConfig({});
  assert.deepEqual([defaults.securityHeaders, defaults.hostCheck, defaults.eventsRecheck, defaults.sessionsPerAccount], [true, true, true, 16]);
  assert.equal(checkedHost(defaults), "127.0.0.1");
  for (const env of [
    { NEXUSWAVE_HOST_CHECK: "0" },
    { NEXUSWAVE_READ_TOKEN: "r".repeat(32) },
    { NEXUSWAVE_TRUSTED_PROXY: "127.0.0.2" },
    { NEXUSWAVE_HOST: "0.0.0.0", NEXUSWAVE_ALLOW_OPEN_READ: "1" },
    { NEXUSWAVE_REQUIRE_LOGIN: "1", NEXUSWAVE_DATA_DIR: "d" },
  ]) {
    assert.equal(checkedHost(loadConfig(env)), null, JSON.stringify(env));
  }
  for (const name of ["NEXUSWAVE_SECURITY_HEADERS", "NEXUSWAVE_HOST_CHECK", "NEXUSWAVE_EVENTS_RECHECK"]) {
    assert.throws(() => loadConfig({ [name]: "off" }), new RegExp(name));
  }
});
