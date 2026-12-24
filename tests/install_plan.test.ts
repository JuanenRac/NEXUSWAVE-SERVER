// NEXUSWAVE-SERVER - deploy/install.sh in plan mode: what it says it would do. Nothing is installed.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { tgz } from "../src/update/simulator";

// The script is for Linux; a machine that already has an installation would answer differently.
const skip = process.platform !== "linux" || existsSync("/opt/nexuswave");
const script = join(import.meta.dirname, "..", "deploy", "install.sh");
const install = (...args: string[]) => spawnSync("bash", [script, ...args], { encoding: "utf8" });

test("a plan lists the checks, the steps and the settings, on ports of its own", { skip }, async () => {
  const root = await mkdtemp(join(tmpdir(), "nx-plan-"));
  const server = join(root, "nexuswave-server-1.2.3.tgz");
  await writeFile(server, tgz({ "dist/server.mjs": "", "dist/web.mjs": "" }));
  const plan = install("--plan", "--lan", "--server", server);
  assert.equal(plan.status, 0, plan.stderr);
  for (const line of ["NEXUSWAVE_PORT=18190", "NEXUSWAVE_ADMIN_TOKEN=<48", "NEXUSWAVE_REQUIRE_LOGIN=1", "NEXUSWAVE_READ_TOKEN=\n", "NEXUSWAVE_TRUSTED_PROXY=127.0.0.2", "NEXUSWAVE_WEB_PORT=18543", "NEXUSWAVE_WEB_HOST=0.0.0.0", "nexuswave-web.service", "StateDirectory=nexuswave", "plan only: nothing was changed"]) {
    assert.ok(plan.stdout.includes(line), line);
  }
  assert.ok(!existsSync("/opt/nexuswave"), "a plan changes nothing");
  assert.ok(plan.stdout.includes("an unsigned package is refused"), "an unsigned package is named");
  // Without --apply nothing is done either.
  const bare = install("--server", server);
  assert.equal(bare.status, 0, bare.stderr);
  assert.ok(bare.stdout.includes("plan only: nothing was changed"), "without --apply it is a plan");
  assert.ok(!existsSync("/opt/nexuswave"));
  const refused = install("--apply", "--server", server);
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /nothing was changed/);
  assert.match(install("--apply", "--plan", "--server", server).stderr, /do not go together/);
  assert.match(install("--rollback", "all").stderr, /server, studio or monitoring/);
  assert.match(install("--rollback", "server", "--server", server).stderr, /takes no package/);
  assert.ok(install("--plan", "--server", server, "--node", "/opt/node22/bin/node").stdout.includes("ExecStart=/opt/node22/bin/node dist/server.mjs"));
  assert.match(install("--plan", "--server", server, "--node", "/home/someone/node").stderr, /outside/);
  assert.match(install("--plan", "--server", server, "--api-port", "18543").stderr, /must differ/);
  assert.match(install("--plan", "--server", server, "--https-port", "80").stderr, /1024/);
  for (const port of ["8443", "8470", "8471", "18081", "18090"]) {
    assert.match(install("--plan", "--server", server, "--https-port", port).stderr, /belongs to other software/, port);
    assert.match(install("--plan", "--server", server, "--api-port", port).stderr, /belongs to other software/, port);
  }
  assert.match(install("--plan", "--server", join(root, "other.tgz")).stderr, /is named/);
  // The backup is part of every installation; the firewall and the updates of the system are never touched by it.
  assert.ok(plan.stdout.includes("enable --now nexuswave-backup.timer"));
  assert.ok(plan.stdout.includes("firewall and updates of the system: not touched"));
  assert.ok(!install("--plan", "--server", server, "--no-backup").stdout.includes("enable --now nexuswave-backup.timer"));
  assert.ok(!plan.stdout.includes("nexuswave-monitoring.service"), "no monitoring unless a package is given");
  const monitoring = join(root, "nexuswave-monitoring-1.2.3.tgz");
  await writeFile(monitoring, tgz({ "src/nexuswave_monitoring/__main__.py": "" }));
  const both = install("--plan", "--server", server, "--monitoring", monitoring);
  assert.equal(both.status, 0, both.stderr);
  for (const line of ["nexuswave-monitoring.service", "NEXUSWAVE_INGEST_TOKEN", "StateDirectory=nexuswave/monitoring"]) {
    assert.ok(both.stdout.includes(line), line);
  }
  assert.ok(!existsSync("/opt/nexuswave"));
});
