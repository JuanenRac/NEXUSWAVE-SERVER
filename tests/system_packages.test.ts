// NEXUSWAVE-SERVER - the Debian packages: only the list that was seen is installed, with a stand-in for apt.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import assert from "node:assert/strict";
import { test } from "node:test";
import { digestOf, newDistribution, parseSimulation, SystemPackages, type SystemReport } from "../src/maintenance/system";

const LIST = "Reading package lists...\nInst zlib1g [1:1.2] (1:1.3 Debian:12 [arm64])\nInst newlib (2.0 Debian:12 [arm64])\nConf newlib (2.0)\n";

function machine(enabled = true) {
  const calls: string[] = [];
  const state = { simulation: LIST, failing: "" };
  const system = new SystemPackages({
    enabled,
    rebootRequired: () => true,
    now: () => 7,
    apt: async (args) => {
      const what = args.includes("update") ? "update" : args.includes("-s") ? "simulate" : "upgrade";
      calls.push(what);
      assert.ok(!args.some((arg) => ["remove", "autoremove", "dist-upgrade", "full-upgrade"].includes(arg)));
      return { code: state.failing === what ? 100 : 0, output: what === "simulate" ? state.simulation : "done\n" };
    },
  });
  const report = async () => ((await system.systemStatus()).body as { report: SystemReport }).report;
  return { system, calls, state, report };
}

test("the lines of a dry run are read and named by a digest", () => {
  const packages = parseSimulation(LIST);
  assert.deepEqual(packages, [{ name: "newlib", from: null, to: "2.0" }, { name: "zlib1g", from: "1:1.2", to: "1:1.3" }]);
  assert.match(digestOf(packages), /^[0-9a-f]{64}$/);
  assert.equal(digestOf([]), "");
  assert.equal(newDistribution([{ name: "base-files", from: "12.4", to: "13.1" }]), true);
  assert.equal(newDistribution([{ name: "base-files", from: "12.4", to: "12.5" }]), false);
});

test("switched off it says so and runs nothing", async () => {
  const { system, calls } = machine(false);
  assert.deepEqual((await system.systemStatus()).body, { enabled: false });
  assert.equal((await system.systemCheck()).status, 403);
  assert.equal((await system.systemUpgrade("x", "system")).status, 403);
  assert.deepEqual(calls, []);
});

test("an upgrade installs exactly the list that was seen", async () => {
  const { system, calls, state, report } = machine();
  assert.equal((await system.systemUpgrade("x", "system")).status, 409);
  assert.equal((await system.systemCheck()).status, 202);
  assert.equal((await system.systemCheck()).status, 409);
  await system.finished;
  const seen = await report();
  assert.deepEqual([seen.state, seen.packages.length, seen.reboot_required, seen.finished_at_ms], ["done", 2, true, 7]);
  assert.equal((await system.systemUpgrade(seen.digest, "yes")).status, 400);
  assert.equal((await system.systemUpgrade("other", "system")).status, 409);

  state.simulation = "Inst openssl [3.0] (3.1 Debian:12 [arm64])\n";
  calls.length = 0;
  await system.systemUpgrade(seen.digest, "system");
  await system.finished;
  assert.deepEqual([(await report()).state, (await report()).error, calls], ["failed", "plan_changed", ["simulate"]]);

  await system.systemCheck();
  await system.finished;
  calls.length = 0;
  await system.systemUpgrade((await report()).digest, "system");
  await system.finished;
  assert.deepEqual([(await report()).state, (await report()).packages, calls], ["done", [], ["simulate", "upgrade"]]);
});

test("a new release of the distribution and a failure of apt are refused", async () => {
  const { system, state, report } = machine();
  state.simulation = "Inst base-files [12.4] (13.1 Debian:13 [arm64])\n";
  await system.systemCheck();
  await system.finished;
  const seen = await report();
  assert.equal(seen.blocked, "new_distribution");
  assert.deepEqual((await system.systemUpgrade(seen.digest, "system")).body, { error: "new_distribution" });

  state.failing = "update";
  await system.systemCheck();
  await system.finished;
  assert.deepEqual([(await report()).state, (await report()).error], ["failed", "lists_failed"]);
});
