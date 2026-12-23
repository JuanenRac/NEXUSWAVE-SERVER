// NEXUSWAVE-SERVER - the switch rules against the cases recorded from NEXUSWAVE-CORE, the simulated chain and its orders.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import assert from "node:assert/strict";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { AuditLog } from "../src/accounts/audit";
import { Sessions } from "../src/accounts/sessions";
import { createApp } from "../src/app";
import { DEFAULTS, RedundancyController, redundancyConfig } from "../src/redundancy/controller";
import { noRedundancy, simulatedRedundancy, SIM_CYCLE_MS, SIM_LOST_FROM_MS, SIMULATED_CHAIN_ID } from "../src/redundancy/source";
import { NodeRegistry } from "../src/registry";

interface Case {
  name: string;
  config: Record<string, unknown>;
  steps: [string, number, ...unknown[]][];
  status: unknown;
  events: unknown[];
}

const cases = JSON.parse(readFileSync(fileURLToPath(new URL("./redundancy_cases.json", import.meta.url)), "utf8")) as Case[];

/** One recorded step: the name of a call of the controller, the time and its arguments. */
function play(controller: RedundancyController, [kind, now, ...rest]: Case["steps"][number]): void {
  if (kind === "observe") controller.observe(rest[0] as "main", rest[1] as { observed_ms: number }, now);
  else if (kind === "peer") controller.peerReport(rest[0] as string, rest[1] as "main", rest[2] as number, now);
  else if (kind === "evaluate") controller.evaluate(now);
  else if (kind === "select") controller.select(rest[0] as "main", rest[1] as string, now);
  else if (kind === "release") controller.release(rest[0] as string, now);
  else if (kind === "unlock") controller.unlock(rest[0] as string, now);
  else assert.fail(`unknown step ${kind}`);
}

test("the rules give what NEXUSWAVE-CORE gave for the same calls", async (t) => {
  assert.ok(cases.length >= 6);
  for (const item of cases) {
    await t.test(item.name, () => {
      const controller = new RedundancyController("fm-1", 0, redundancyConfig(item.config));
      for (const step of item.steps) play(controller, step);
      const last = item.steps[item.steps.length - 1][1];
      assert.deepEqual(controller.status(last), item.status);
      assert.deepEqual(controller.events(), item.events);
    });
  }
});

test("automatic return is off unless set, and settings out of range or unknown are refused", () => {
  assert.equal(DEFAULTS.automatic_return, false);
  assert.equal(redundancyConfig({}).automatic_return, false);
  assert.equal(redundancyConfig({ automatic_return: true }).automatic_return, true);
  for (const wrong of [{ automatic_return: 1 }, { switch_hold_off_ms: 99 }, { max_events: 10.5 }, { rf_on: true }, { return_hold_off_ms: 100 }, []]) {
    assert.throws(() => redundancyConfig(wrong), JSON.stringify(wrong));
  }
  assert.throws(() => new RedundancyController("Bad Id", 0));
});

test("the simulated chain leaves the main leg when its link is lost and stays on the backup", () => {
  let now = 1_000_000;
  const redundancy = simulatedRedundancy(redundancyConfig(), () => now);
  const active = () => redundancy.list().chains[0].active;
  const run = (until: number) => {
    for (; now <= until; now += 500) redundancy.tick();
  };
  run(1_000_000 + SIM_LOST_FROM_MS - 500);
  assert.equal(active(), "main");
  run(1_000_000 + SIM_LOST_FROM_MS + 5000);
  assert.equal(active(), "backup");
  run(1_000_000 + SIM_CYCLE_MS - 500);
  assert.equal(active(), "backup");
  assert.equal(redundancy.list().simulated, true);
});

test("without the simulation there is no chain", () => {
  const redundancy = noRedundancy();
  assert.deepEqual(redundancy.list(), { chains: [], simulated: false });
  assert.equal(redundancy.find(SIMULATED_CHAIN_ID), null);
});

test("an order is written to the audit log with who gave it and a refused one changes nothing", async (t) => {
  const ADMIN = "a".repeat(32);
  const redundancy = simulatedRedundancy();
  const audit = new AuditLog();
  const written: unknown[] = [];
  audit.write = (entry) => void written.push(entry);
  const server = createApp(
    new NodeRegistry(), null, undefined, undefined, undefined, undefined, { adminToken: ADMIN, backend: null },
    { users: null, sessions: new Sessions(), audit }, undefined, undefined, undefined, undefined, redundancy,
  ).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/redundancy/${SIMULATED_CHAIN_ID}/override`;
  const send = (body: unknown) => fetch(url, { method: "POST", headers: { authorization: `Bearer ${ADMIN}`, "content-type": "application/json" }, body: JSON.stringify(body) });
  for (const wrong of [{}, [], ["backup"], { leg: "backup", confirm: true }]) assert.equal((await send(wrong)).status, 400, JSON.stringify(wrong));
  assert.equal(written.length, 0);
  assert.equal(redundancy.list().chains[0].active, "main");
  assert.equal((await send({ leg: "backup" })).status, 200);
  assert.deepEqual(written.map((entry) => { const { actor, action, target } = entry as Record<string, string>; return [actor, action, target]; }),
    [["admin-token", "redundancy override backup", SIMULATED_CHAIN_ID]]);
});
