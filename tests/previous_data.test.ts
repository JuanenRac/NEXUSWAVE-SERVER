// NEXUSWAVE-SERVER - this server on the data folder and the backup that the published release 0.0.8 wrote.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.
//
// The files in tests/fixtures were written by the package of the release itself, driven through its API with made-up values.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { cp, mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const root = join(import.meta.dirname, "..");
const fixtures = join(import.meta.dirname, "fixtures");
const password = "Fixture-password-2026";

async function freePort(): Promise<number> {
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address() as AddressInfo;
  probe.close();
  return port;
}

test("the data folder of the release 0.0.8 is taken as it is, and its backup restores", { timeout: 60_000 }, async (t) => {
  const data = await mkdtemp(join(tmpdir(), "nexuswave-previous-"));
  await cp(join(fixtures, "data-0.0.8"), data, { recursive: true });
  const port = await freePort();
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("NEXUSWAVE_")));
  const child = spawn(process.execPath, ["--import", "tsx", "src/server.ts"], {
    cwd: root,
    env: { ...env, NEXUSWAVE_DATA_DIR: data, NEXUSWAVE_PORT: String(port), NEXUSWAVE_HOST: "127.0.0.1", NEXUSWAVE_SIMULATE_AUTOMATION: "1" },
    stdio: ["ignore", "ignore", "pipe"],
  });
  let errors = "";
  child.stderr.on("data", (chunk) => (errors += String(chunk)));
  const ended = once(child, "exit");
  t.after(async () => {
    child.kill();
    await ended;
    await rm(data, { recursive: true, force: true });
  });
  const url = `http://127.0.0.1:${port}`;
  for (let attempt = 0; ; attempt++) {
    try {
      if ((await fetch(`${url}/healthz`)).ok) break;
    } catch {
      assert.ok(child.exitCode === null && attempt < 300, `the server did not start: ${errors}`);
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  let token = "";
  const call = async (method: string, path: string, body?: unknown): Promise<any> => {
    const reply = await fetch(url + path, {
      method,
      headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body === undefined ? {} : { "content-type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    assert.ok(reply.ok, `${method} ${path}: ${reply.status}`);
    return reply.json();
  };
  token = (await call("POST", "/api/v1/login", { name: "owner", password })).token;
  const state = async () => {
    assert.deepEqual((await call("GET", "/api/v1/users")).users.map((user: { name: string }) => user.name).sort(), ["operator1", "owner"]);
    assert.equal((await call("GET", "/api/v1/automation/schedule")).sources[0].name, "FIXTURE");
    assert.equal((await call("GET", "/api/v1/history-settings")).retention_hours, 48);
    assert.equal((await call("GET", "/api/v1/pairing-settings")).pairing, true);
    const warnings = await call("GET", "/api/v1/rds-alerts");
    assert.deepEqual([warnings.tmc, warnings.ews], [true, true]);
    assert.equal((await call("GET", "/api/v1/nodes/tx-1/power-schedule")).programme.enabled, true);
  };
  await state();
  const [alarm] = (await call("GET", "/api/v1/alarms")).active;
  assert.deepEqual([alarm.code, alarm.acknowledged, alarm.acknowledged_by, alarm.message], ["level_silence", true, "owner", "level_dbfs -70 [simulated]"]);
  assert.deepEqual((await call("GET", "/api/v1/nodes")).nodes.map((node: { node_id: string }) => node.node_id).sort(), ["mpx-1", "tx-1"]);
  const emission = await call("GET", "/api/v1/emission");
  assert.equal(emission.silences[0].node_id, "mpx-1");
  // What did not exist in 0.0.8 starts as from the factory.
  assert.deepEqual(await call("GET", "/api/v1/alarm-settings"), { message_language: null });
  assert.equal((await call("GET", "/api/v1/network")).path_alarm, true);
  const notices = await call("GET", "/api/v1/notices");
  assert.equal(notices.email.enabled, false);

  const backup = JSON.parse(await readFile(join(fixtures, "backup-0.0.8.json"), "utf8")) as unknown;
  await call("POST", "/api/v1/restore", { passphrase: password, confirm: "restore", backup });
  token = (await call("POST", "/api/v1/login", { name: "owner", password })).token;
  await state();
  assert.ok(child.exitCode === null, errors);
});
