// NEXUSWAVE-SERVER - health, logs, diagnostics and restart: who may, and that no secret leaves.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, writeFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { ReadGuard } from "../src/access";
import { AuditLog } from "../src/accounts/audit";
import { Sessions } from "../src/accounts/sessions";
import { createApp } from "../src/app";
import { noChain } from "../src/chain";
import { loadConfig, publicSettings } from "../src/config";
import { FailureLimiter } from "../src/limiter";
import { NodeRegistry } from "../src/registry";
import { systemInfo } from "../src/system/info";
import { Logbook } from "../src/system/logbook";

const ADMIN = "made-up-administrator-value-0001";
const INGEST = "made-up-sender-value-000000002";

async function start(context: TestContext, restart: (() => void) | null = null, adminToken: string | null = ADMIN) {
  const logbook = new Logbook([ADMIN, INGEST]);
  const accounts = { users: null, sessions: new Sessions(), audit: new AuditLog() };
  const app = createApp(new NodeRegistry(), INGEST, () => {}, noChain, new FailureLimiter(), new ReadGuard(),
    { adminToken, backend: null }, accounts, () => {}, {
      dataDir: null,
      logbook,
      health: () => ({ storage: "off", mqtt: "off", updates: "off", restart: restart !== null }),
      settings: publicSettings(loadConfig({ NEXUSWAVE_ADMIN_TOKEN: ADMIN, NEXUSWAVE_MQTT_URL: "mqtts://someone:hidden@192.168.7.9" })),
      restart,
    });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  context.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/system`;
  const call = (path: string, value: string | null = ADMIN, body?: unknown) =>
    fetch(base + path, {
      method: body === undefined ? "GET" : "POST",
      headers: { ...(value === null ? {} : { authorization: `Bearer ${value}` }), "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  return { call, logbook, accounts };
}

test("the system routes are closed without an administrator, and to anyone else", async (context) => {
  const { call } = await start(context);
  for (const path of ["", "/logs", "/diagnostics"]) {
    assert.equal((await call(path, null)).status, 401, path);
    assert.equal((await call(path, INGEST)).status, 401, path);
  }
  assert.equal((await call("/restart", null, { confirm: "restart" })).status, 401);
  const closed = await start(context, null, null);
  assert.equal((await closed.call("", null)).status, 503);
});

test("health says the version and what is on", async (context) => {
  const { call } = await start(context);
  const body = (await (await call("")).json()) as { system: { version: string; memory: { total: number } }; health: { mqtt: string } };
  assert.match(body.system.version, /^\d+\.\d+\.\d+$/);
  assert.ok(body.system.memory.total > 0);
  assert.equal(body.health.mqtt, "off");
});

test("the machine figures are null where the system tells nothing", async () => {
  const folder = await mkdtemp(join(tmpdir(), "nx-system-"));
  await writeFile(join(folder, "temp"), "48250\n");
  assert.equal((await systemInfo(folder, join(folder, "temp"))).temperature_c, 48.25);
  const none = await systemInfo(null, join(folder, "absent"));
  assert.equal(none.temperature_c, null);
  assert.equal(none.disk, null);
});

test("the log keeps the newest lines and cuts secrets out", () => {
  const logbook = new Logbook([INGEST, null, ""], 2);
  const silent = (..._args: unknown[]): void => {};
  const target = { log: silent, warn: silent, error: silent };
  logbook.capture(target);
  target.log("first");
  target.warn("sent", INGEST, "and Bearer abc.def");
  target.error("broker mqtt://someone:hidden@broker.local:1883 refused");
  assert.deepEqual(logbook.read().map((line) => [line.level, line.text]), [
    ["warn", "sent [secret] and Bearer [secret]"],
    ["error", "broker mqtt://[secret]@broker.local:1883 refused"],
  ]);
  assert.equal(logbook.read(1).length, 1);
});

test("the diagnostics file holds no token, account or address", async (context) => {
  const { call, logbook, accounts } = await start(context);
  accounts.audit.write({ actor: "maria", address: "192.168.7.20", action: "login", status: 200, target: "pedro" });
  logbook.add("info", "audit: login by maria from 192.168.7.20: 200");
  logbook.add("error", `connect 192.168.7.9 and fe80::1:2:3 failed with ${ADMIN}`);
  const response = await call("/diagnostics");
  assert.match(response.headers.get("content-disposition") ?? "", /attachment/);
  const text = await response.text();
  for (const hidden of [ADMIN, INGEST, "maria", "pedro", "hidden", "192.168.7", "fe80::"]) assert.ok(!text.includes(hidden), hidden);
  const body = JSON.parse(text) as { audit: unknown[]; logs: { text: string }[]; settings: { admin_token_set: boolean } };
  assert.equal(body.settings.admin_token_set, true);
  assert.equal(body.logs.length, 1);
  assert.equal(body.audit.length, 1);
  const lines = (await (await call("/logs?limit=1")).json()) as { lines: unknown[] };
  assert.equal(lines.lines.length, 1);
});

test("a restart is off by default, asks for confirmation and happens once", async (context) => {
  assert.equal(loadConfig({}).restart, false);
  const off = await start(context);
  const refused = await off.call("/restart", ADMIN, { confirm: "restart" });
  assert.equal(refused.status, 403);
  assert.deepEqual(await refused.json(), { error: "restart_off" });
  let restarts = 0;
  const on = await start(context, () => (restarts += 1));
  assert.equal((await on.call("/restart", ADMIN, {})).status, 400);
  assert.equal(restarts, 0);
  assert.equal((await on.call("/restart", ADMIN, { confirm: "restart" })).status, 202);
  assert.equal((await on.call("/restart", ADMIN, { confirm: "restart" })).status, 429);
  assert.equal(restarts, 1);
  assert.deepEqual((await on.accounts.audit.read(10)).map((entry) => entry.status), [429, 202, 400]);
});
