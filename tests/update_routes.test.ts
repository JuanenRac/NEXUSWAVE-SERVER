// NEXUSWAVE-SERVER - the update routes, the local socket of the helper, the signing tool and the installer plan.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { createApp } from "../src/app";
import { loadConfig } from "../src/config";
import { FailureLimiter } from "../src/limiter";
import { parseSignature, publicKeyFrom, verifyPackage } from "../src/maintenance/package";
import { HelperClient, helperServer, SIGNATURE_HEADER } from "../src/maintenance/service";
import { NodeRegistry } from "../src/registry";
import type { UpdateOptions } from "../src/update/routes";
import { releaseFiles, simulatedEngine, tgz } from "../src/update/simulator";

const word = "a".repeat(32);
const run = promisify(execFile);
const root = fileURLToPath(new URL("..", import.meta.url));

async function withServer(updates: UpdateOptions | undefined, work: (call: (method: string, path: string, init?: RequestInit, auth?: string) => Promise<Response>) => Promise<void>) {
  const server = createApp(new NodeRegistry(), null, undefined, undefined, undefined, undefined, updates).listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    await work((method, path, init = {}, auth = `Bearer ${word}`) =>
      fetch(base + path, { method, ...init, headers: { authorization: auth, connection: "close", ...(init.headers as Record<string, string>) } }));
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

const json = (data: unknown): RequestInit => ({ body: JSON.stringify(data), headers: { "content-type": "application/json" } });

test("without an administrator token every update route is closed", async () => {
  await withServer(undefined, async (call) => {
    for (const [method, path] of [["GET", "/api/v1/update"], ["POST", "/api/v1/update/apply"]]) {
      const reply = await call(method, path);
      assert.equal(reply.status, 503);
      assert.deepEqual(await reply.json(), { error: "admin_disabled" });
    }
  });
});

test("only the administrator passes, wrong tokens are counted, and updating starts off", async () => {
  await withServer({ adminToken: word, backend: null, limiter: new FailureLimiter(2) }, async (call) => {
    assert.deepEqual(await (await call("GET", "/api/v1/update")).json(), { enabled: false });
    assert.equal((await call("POST", "/api/v1/update/check", json({ component: "server" }))).status, 403);
    assert.equal((await call("GET", "/api/v1/update", {}, "Bearer wrong")).status, 401);
    assert.equal((await call("GET", "/api/v1/update", {}, "")).status, 401);
    assert.equal((await call("GET", "/api/v1/update")).status, 429);
  });
});

test("an update goes from check to apply over HTTP, through the local socket of the helper", async () => {
  const folder = await mkdtemp(join(tmpdir(), "nx-socket-"));
  const { engine, release } = await simulatedEngine(join(folder, "machine"));
  const socket = process.platform === "win32" ? `\\\\.\\pipe\\nx-test-${process.pid}` : join(folder, "h.sock");
  const helper = helperServer(engine).listen(socket);
  await once(helper, "listening");
  let clock = 1_000_000;
  try {
    await withServer({ adminToken: word, backend: new HelperClient(socket), now: () => clock }, async (call) => {
      const status = (await (await call("GET", "/api/v1/update")).json()) as { enabled: boolean; components: { server: { installed: string } } };
      assert.equal(status.enabled, true);
      assert.equal(status.components.server.installed, "0.0.1");

      const next = release("server", "0.0.5");
      const sent = await call("POST", "/api/v1/update/package?component=server", {
        body: new Uint8Array(next.archive),
        headers: { "content-type": "application/octet-stream", [SIGNATURE_HEADER]: Buffer.from(next.signature).toString("base64") },
      });
      assert.equal(sent.status, 200);
      const { plan } = (await sent.json()) as { plan: { id: string; version: string } };
      assert.equal(plan.version, "0.0.5");
      assert.equal((await call("POST", "/api/v1/update/apply", json({ plan: plan.id, confirm: "server" }))).status, 202);
      await engine.finished;
      assert.equal(await engine.installed("server"), "0.0.5");
      assert.equal((await call("POST", "/api/v1/update/apply", json({ plan: plan.id, confirm: "server" }))).status, 429);
      clock += 6 * 60_000;
      assert.equal((await call("POST", "/api/v1/update/apply", json({ plan: plan.id, confirm: "server" }))).status, 409);
      assert.equal((await call("POST", "/api/v1/update/rollback", json({ component: "server", confirm: "server" }))).status, 202);
      await engine.finished;
      assert.equal((await call("POST", "/api/v1/update/check", json({ component: "studio" }))).status, 200);
    });
  } finally {
    helper.close();
  }
});

test("a file over the limit is answered, not cut, over the socket", async () => {
  const folder = await mkdtemp(join(tmpdir(), "nx-large-"));
  const { engine, release } = await simulatedEngine(join(folder, "machine"), { maxBytes: 64 });
  const socket = process.platform === "win32" ? `\\\\.\\pipe\\nx-large-${process.pid}` : join(folder, "h.sock");
  const helper = helperServer(engine).listen(socket);
  await once(helper, "listening");
  try {
    await withServer({ adminToken: word, backend: new HelperClient(socket) }, async (call) => {
      const next = release("server", "0.0.5");
      const sent = await call("POST", "/api/v1/update/package?component=server", {
        body: new Uint8Array(Buffer.alloc(3 * 1024 * 1024)),
        headers: { "content-type": "application/octet-stream", [SIGNATURE_HEADER]: Buffer.from(next.signature).toString("base64") },
      });
      assert.deepEqual([sent.status, await sent.json()], [413, { error: "too_large" }]);
    });
  } finally {
    helper.close();
  }
});

test("a helper that is not there is said, not waited for", async () => {
  const gone = process.platform === "win32" ? "\\\\.\\pipe\\nx-test-nobody" : join(tmpdir(), "nx-nobody.sock");
  const reply = await new HelperClient(gone).status();
  assert.deepEqual(reply, { status: 503, body: { error: "helper_unavailable" } });
});

test("the settings: off by default, the administrator token is its own, the simulator is asked for", () => {
  assert.equal(loadConfig({}).adminToken, null);
  assert.equal(loadConfig({}).update, "off");
  assert.equal(loadConfig({ NEXUSWAVE_UPDATE: "1" }).update, "helper");
  assert.equal(loadConfig({ NEXUSWAVE_UPDATE_SIMULATE: "1" }).update, "simulate");
  assert.throws(() => loadConfig({ NEXUSWAVE_ADMIN_TOKEN: "short" }));
  assert.throws(() => loadConfig({ NEXUSWAVE_ADMIN_TOKEN: word, NEXUSWAVE_INGEST_TOKEN: word }));
  assert.throws(() => loadConfig({ NEXUSWAVE_ADMIN_TOKEN: word, NEXUSWAVE_READ_TOKEN: word }));
});

test("the signing tool makes what the helper accepts, and does not write over a key", async () => {
  const folder = await mkdtemp(join(tmpdir(), "nx-sign-"));
  const tool = join(root, "tools", "sign_package.mjs");
  const key = join(folder, "k.pem");
  const made = (await run(process.execPath, [tool, "--new-key", key])).stdout.trim();
  await assert.rejects(run(process.execPath, [tool, "--new-key", key]));
  assert.equal((await run(process.execPath, [tool, "--key", key, "--public"])).stdout.trim(), made);
  const file = join(folder, "nexuswave-server-0.0.7.tgz");
  await writeFile(file, tgz(releaseFiles("server", "0.0.7")));
  await run(process.execPath, [tool, "--key", key, file]);
  const signature = parseSignature(await readFile(`${file}.sig.json`, "utf8"));
  assert.ok((await verifyPackage(file, signature, publicKeyFrom(made.split("=")[1]))).length > 0);
});

test("the installer says what it would do and changes nothing", { skip: process.platform === "win32" }, async () => {
  const { stdout } = await run("bash", [join(root, "deploy", "install.sh"), "--plan", "--server", "nexuswave-server-0.0.3.tgz", "--studio", "nexuswave-studio-0.0.3.tgz"]);
  for (const part of ["useradd", "server/releases/0.0.3", "studio/releases/0.0.3", "nexuswave-maintenance.service", "npm ci --omit=dev"]) {
    assert.ok(stdout.includes(part), part);
  }
  await assert.rejects(run("bash", [join(root, "deploy", "install.sh"), "--plan", "--server", "other.tgz"]));
});
