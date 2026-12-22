// NEXUSWAVE-SERVER - the HTTPS front: files of Studio, the API and the event socket behind it. Loopback only, throwaway certificate.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { request } from "node:https";
import { type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { WebSocket } from "ws";
import { AuditLog } from "../src/accounts/audit";
import { Sessions } from "../src/accounts/sessions";
import { createApp } from "../src/app";
import { noChain } from "../src/chain";
import { FailureLimiter } from "../src/limiter";
import { ReadGuard, trustProxy } from "../src/access";
import { attachEvents } from "../src/events";
import { NodeRegistry } from "../src/registry";
import { studioFile, webServer } from "../src/web/server";

const withOpenssl = (() => {
  try {
    execFileSync("openssl", ["version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

const get = (ca: Buffer, port: number, path: string, method = "GET", body = "", headers: Record<string, string> = {}) =>
  new Promise<{ status: number; headers: Record<string, unknown>; text: string }>((resolve, reject) => {
    const outgoing = request({ host: "127.0.0.1", port, path, method, headers, ca }, (response) => {
      let text = "";
      response.setEncoding("utf8");
      response.on("data", (chunk) => (text += chunk));
      response.on("end", () => resolve({ status: response.statusCode ?? 0, headers: response.headers, text }));
    });
    outgoing.on("error", reject);
    outgoing.end(body);
  });

test("Studio files never leave their folder", async () => {
  const root = await mkdtemp(join(tmpdir(), "nx-web-"));
  await mkdir(join(root, "dist", "assets"), { recursive: true });
  await writeFile(join(root, "secret"), "no");
  await writeFile(join(root, "dist", "index.html"), "index");
  await writeFile(join(root, "dist", "assets", "a.js"), "a");
  const dist = join(root, "dist");
  assert.equal(await studioFile(dist, "/assets/a.js"), join(dist, "assets", "a.js"));
  assert.equal(await studioFile(dist, "/some/view"), join(dist, "index.html"));
  assert.equal(await studioFile(dist, "/"), join(dist, "index.html"));
  // An absolute path, and a sibling whose name starts like the root, stay below the root.
  await mkdir(join(root, "dist-old"));
  await writeFile(join(root, "dist-old", "x"), "no");
  assert.equal(await studioFile(dist, `/${join(root, "secret").replaceAll("\\", "/")}`), join(dist, "index.html"));
  assert.equal(await studioFile(dist, "//etc/passwd"), join(dist, "index.html"));
  for (const path of ["/../dist-old/x", "/%2e%2e%2fdist-old%2fx", "/../secret", "/%2e%2e/secret", "/assets/..%2f..%2fsecret", "/..%5csecret", "/%00", "/%zz"]) {
    assert.equal(await studioFile(dist, path), null, path);
  }
});

test("the front serves Studio and passes the API and the events on", { skip: !withOpenssl }, async (t) => {
  const root = await mkdtemp(join(tmpdir(), "nx-web-"));
  const [cert, key] = [join(root, "server.crt"), join(root, "server.key")];
  // A configuration of its own: a machine may have one of another program named in OPENSSL_CONF.
  const conf = join(root, "openssl.cnf");
  await writeFile(conf, "[req]\ndistinguished_name=name\n[name]\n");
  execFileSync("openssl", ["req", "-config", conf, "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-days", "1",
    "-subj", "/CN=localhost", "-addext", "subjectAltName=IP:127.0.0.1", "-keyout", key, "-out", cert], { stdio: "ignore" });
  await writeFile(join(root, "index.html"), "<p>studio</p>");

  const registry = new NodeRegistry();
  const admin = "a".repeat(24);
  const audit = new AuditLog();
  const app = createApp(registry, "i".repeat(24), () => {}, noChain, new FailureLimiter(), new ReadGuard(),
    { adminToken: admin, backend: null, limiter: new FailureLimiter() }, { users: null, sessions: new Sessions(), audit });
  const upstream = createServer(app);
  attachEvents(upstream, () => '{"type":"state","nodes":[]}', 4);
  trustProxy(upstream, "127.0.0.1");
  await new Promise<void>((done) => upstream.listen(0, "127.0.0.1", done));
  const ca = readFileSync(cert);
  const web = webServer({ cert: ca, key: readFileSync(key), root, upstream: new URL(`http://127.0.0.1:${(upstream.address() as AddressInfo).port}`) });
  await new Promise<void>((done) => web.listen(0, "127.0.0.1", done));
  const port = (web.address() as AddressInfo).port;
  t.after(() => {
    web.closeAllConnections();
    web.close();
    upstream.closeAllConnections();
    upstream.close();
  });

  const page = await get(ca, port, "/");
  assert.equal(page.status, 200);
  assert.equal(page.text, "<p>studio</p>");
  assert.equal(page.headers["x-frame-options"], "DENY");
  assert.equal(page.headers["strict-transport-security"], undefined);
  assert.equal((await get(ca, port, "/", "POST")).status, 405);
  assert.equal((await get(ca, port, "/healthz")).text, '{"status":"ok"}');
  assert.equal((await get(ca, port, "/api/v1/nodes?x=1")).text, '{"nodes":[]}');
  assert.equal((await get(ca, port, "/api/v1/messages", "POST", "{}", { "content-type": "application/json" })).status, 401);

  // A body of the size of the largest restore goes through whole: the server answers about its content, not about its size.
  const large = JSON.stringify({ confirm: "no", backup: "x".repeat(899 * 1024) });
  const restore = await get(ca, port, "/api/v1/restore", "POST", large, { "content-type": "application/json", authorization: `Bearer ${admin}` });
  assert.notEqual(restore.status, 413);
  assert.notEqual(restore.status, 502);

  const socket = new WebSocket(`wss://127.0.0.1:${port}/api/v1/events`, { ca, origin: `https://127.0.0.1:${port}` });
  const first = await new Promise<string>((done, fail) => {
    socket.on("message", (data) => done(String(data)));
    socket.on("error", fail);
  });
  assert.equal(first, '{"type":"state","nodes":[]}');
  socket.terminate();

  const other = new WebSocket(`wss://127.0.0.1:${port}/api/v1/events`, { ca, origin: "https://elsewhere.example" });
  await new Promise<void>((done) => other.on("error", () => done()));

  upstream.closeAllConnections();
  upstream.close();
  assert.equal((await get(ca, port, "/healthz")).status, 502);
});
