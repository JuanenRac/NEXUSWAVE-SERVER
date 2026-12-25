// NEXUSWAVE-SERVER - the power timetable against a simulated node: fault, interlock and mute, the orders sent and the changes
// kept across restarts.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import type { Envelope } from "../src/contracts";
import { CommandCenter, POWER_SET } from "../src/monitoring/commands";
import { PowerSchedules, type PowerLink } from "../src/power/routes";
import { emptyPower, parsePower, type PowerProgramme } from "../src/power/schedule";
import { DataDir } from "../src/storage";

const AT = new Date(2026, 11, 24, 9, 0).getTime();
const programme = (more: Partial<PowerProgramme> = {}): PowerProgramme =>
  ({ ...emptyPower(), enabled: true, max_w: 100, default_w: 40, send: true, ...more });

const report = (metrics: Record<string, number>, simulated = true): Envelope => ({
  schema_version: "0.0.1", msg_type: "transmitter.status", msg_id: "m", timestamp_ms: 1, source: "tx-1",
  payload: { node_id: "tx-1", metrics, simulated },
});

function bench() {
  const published: { power_w: number }[] = [];
  const commands = new CommandCenter((_topic, payload) => {
    const message = JSON.parse(payload) as { payload: { name: string; arguments: { power_w: number } } };
    assert.equal(message.payload.name, POWER_SET);
    published.push(message.payload.arguments);
    return true;
  }, 5000, () => `order-${published.length}`);
  const state = { online: true, critical: false };
  const link: PowerLink = {
    send: (nodeId, powerW, nowMs) => commands.send(nodeId, POWER_SET, { power_w: powerW }, 30_000, "test", nowMs),
    command: (requestId, nowMs) => commands.list(nowMs).find((item) => item.request_id === requestId),
    online: () => state.online,
    critical: () => state.critical,
  };
  const answer = (result: "ack" | "done" | "nack", nowMs: number): void => {
    commands.reply({
      schema_version: "0.0.1", msg_type: "node.command.result", msg_id: "r", timestamp_ms: nowMs, source: "tx-1",
      correlation_id: `order-${published.length - 1}`, result, payload: { request_id: `order-${published.length - 1}` },
    }, nowMs);
  };
  return { published, commands, state, link, answer };
}

async function folder(t: TestContext): Promise<DataDir> {
  const path = await mkdtemp(join(tmpdir(), "nexuswave-power-"));
  t.after(() => rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  return DataDir.open(path);
}

test("nothing is sent unless send is on and the node is there", async () => {
  const { published, state, link } = bench();
  const power = new PowerSchedules(null, link);
  await power.set("tx-1", programme({ send: false }), AT);
  assert.equal(published.length, 0);
  state.online = false;
  await power.set("tx-1", programme(), AT);
  assert.equal(published.length, 0);
  state.online = true;
  power.tick(AT + 1000);
  power.tick(AT + 2000);
  assert.deepEqual(published, [{ power_w: 40 }]);
});

test("a fault, the interlock and mute come before the timetable, and the level returns when they end", async () => {
  const { published, state, link, answer } = bench();
  const power = new PowerSchedules(null, link);
  await power.set("tx-1", programme(), AT);
  answer("done", AT + 100);
  const holds: [Record<string, number>, string][] = [[{ fault_active: 1 }, "fault"], [{ interlock_open: 1 }, "interlock"], [{ muted: 1 }, "mute"]];
  let now = AT;
  for (const [metrics, reason] of holds) {
    now += 10_000;
    power.addMessage(report(metrics), now);
    power.tick(now);
    const status = power.status("tx-1", now);
    assert.deepEqual([status.level_w, status.reason, status.next, status.simulated], [0, reason, null, true]);
    assert.deepEqual(published.at(-1), { power_w: 0 });
    answer("done", now + 100);
    now += 10_000;
    power.addMessage(report({ fault_active: 0 }), now);
    power.tick(now);
    assert.equal(power.status("tx-1", now).level_w, 40);
    assert.deepEqual(published.at(-1), { power_w: 40 });
    answer("done", now + 100);
  }
  state.critical = true;
  power.tick(now + 1000);
  assert.equal(power.status("tx-1", now + 1000).reason, "fault");
  state.critical = false;
  await power.set("tx-1", programme({ mute: true }), now + 2000);
  assert.deepEqual([power.status("tx-1", now + 2000).level_w, power.status("tx-1", now + 2000).reason], [0, "mute"]);
  assert.deepEqual(power.control("tx-1", now + 2000), { timetable: true, hold: "mute" });
});

test("an order without answer or refused is sent again after a while, and a restarted node gets its setpoint", async () => {
  const { published, link, answer } = bench();
  const power = new PowerSchedules(null, link);
  await power.set("tx-1", programme(), AT);
  power.tick(AT + 10_000);
  assert.equal(published.length, 1);
  power.tick(AT + 31_000);
  assert.equal(published.length, 2);
  answer("nack", AT + 31_100);
  power.tick(AT + 61_000);
  assert.equal(published.length, 2);
  power.tick(AT + 92_000);
  assert.equal(published.length, 3);
  answer("done", AT + 92_100);
  power.addMessage(report({ power_setpoint_w: 40 }), AT + 100_000);
  power.tick(AT + 130_000);
  assert.equal(published.length, 3);
  power.addMessage(report({ power_setpoint_w: 300, power_max_w: 500 }), AT + 140_000);
  power.tick(AT + 140_000);
  assert.equal(published.length, 4);
  // The node's own maximum below the timetable lowers the order to it, and is not a lost setpoint afterwards.
  answer("done", AT + 140_100);
  power.addMessage(report({ power_setpoint_w: 25, power_max_w: 25 }), AT + 150_000);
  power.tick(AT + 150_000);
  assert.deepEqual(published.at(-1), { power_w: 25 });
  answer("done", AT + 150_100);
  power.tick(AT + 200_000);
  assert.equal(published.length, 5);
  assert.deepEqual(power.status("tx-1", AT + 200_000).limited, { requested_w: 40, max_w: 25 });
  assert.equal(power.status("tx-1", AT + 200_000).level_w, 25);
});

test("a power above the maximum of the node is limited to it", () => {
  const power = new PowerSchedules(null);
  assert.equal(power.limit("tx-1", 500), null);
  power.addMessage(report({ power_max_w: 300 }), AT);
  assert.deepEqual(power.limit("tx-1", 500), { requested_w: 500, max_w: 300 });
  assert.equal(power.limit("tx-1", 300), null);
  power.addMessage(report({ power_max_w: 0 }), AT);
  assert.equal(power.limit("tx-1", 500), null);
});

test("the timetable resumes by itself when the node goes silent after a fault, the interlock or mute", async () => {
  const cases: Record<string, number>[] = [{ fault_active: 1 }, { interlock_open: 1 }, { muted: 1 }];
  for (const metrics of cases) {
    const { published, state, link, answer } = bench();
    const power = new PowerSchedules(null, link);
    await power.set("tx-1", programme(), AT);
    answer("done", AT + 100);
    state.critical = "fault_active" in metrics;
    power.addMessage(report(metrics), AT + 1000);
    power.tick(AT + 1000);
    assert.equal(power.status("tx-1", AT + 1000).level_w, 0);
    answer("done", AT + 1100);
    power.tick(AT + 181_000);
    assert.equal(power.status("tx-1", AT + 181_000).level_w, 0);
    power.tick(AT + 182_000);
    assert.deepEqual([power.status("tx-1", AT + 182_000).level_w, power.status("tx-1", AT + 182_000).reason], [40, "default"]);
    assert.deepEqual(published.at(-1), { power_w: 40 });
  }
});

test("the report of a node gives its frequency and whether it takes power orders", async () => {
  const power = new PowerSchedules(null);
  const announce = (capabilities: unknown, source = "tx-1"): Envelope =>
    ({ ...report({}), msg_type: "node.capabilities.report", payload: { node_id: source, capabilities } });
  power.addMessage(report({ frequency_mhz: 98 }), AT);
  const seen = () => {
    const node = power.status("tx-1", AT + 1000).node;
    return [node?.frequency_mhz, node?.power_control];
  };
  assert.deepEqual(seen(), [98, null]);
  power.addMessage(announce(["identify", "restart"]), AT);
  assert.deepEqual(seen(), [98, false]);
  power.addMessage(announce(["identify", "transmitter.power.set"]), AT);
  assert.deepEqual(seen(), [98, true]);
  // A report for another node, or without a list, changes nothing.
  power.addMessage(announce([], "tx-2"), AT);
  power.addMessage(announce("transmitter.power.set"), AT);
  assert.deepEqual(seen(), [98, true]);
  power.addMessage(report({}), AT);
  assert.deepEqual(seen(), [null, true]);
});

test("the level changes survive a restart, and the backup carries the timetables", async (t) => {
  const data = await folder(t);
  const power = new PowerSchedules(data);
  await power.set("tx-1", programme({ send: false }), AT);
  await power.set("tx-1", programme({ send: false, mute: true }), AT + 1000);
  await data.flush();
  const again = new PowerSchedules(data);
  await again.load();
  again.tick(AT + 5000);
  assert.deepEqual(again.status("tx-1", AT + 5000).changes.map((change) => [change.power_w, change.reason]), [[0, "mute"], [40, "default"]]);
  await data.flush();
  const part = again.backup();
  const kept = JSON.parse(JSON.stringify(part.read())) as unknown;
  const empty = new PowerSchedules();
  await empty.backup().write(empty.backup().parse(kept));
  assert.equal(empty.status("tx-1", AT).programme.mute, true);
  assert.equal(part.parse({ "tx-1": { enabled: 1 } }), null);
  assert.equal(part.parse([]), null);
  assert.ok(parsePower({ enabled: false, max_w: 0, default_w: 0, ramp_s: 0, slots: [], override: null }));
});
