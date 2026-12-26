// NEXUSWAVE-SERVER - traffic messages and emergency warnings: off from the factory, confirmed, logged and limited in time.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createApp } from "../src/app";
import { CommandCenter } from "../src/monitoring/commands";
import { forLive, readAlertKeys, withAlarmOff, type AlertKeys } from "../src/rds/alertKeys";
import { LIMIT_ACTOR, parseAlertSwitches, RdsAlerts } from "../src/rds/alerts";
import { parseProgramme, emptyProgramme } from "../src/rds/model";
import { NodeRegistry } from "../src/registry";
import { DataDir } from "../src/storage";

const HEAD = "nexuswave-rds=1\npi=E2C1\n";
const ALARM = `${HEAD}ews=1\news_alarm=alarm\n`;

function world(folder: DataDir | null = null) {
  const sent: { topic: string; settings: string }[] = [];
  let broker = true;
  let next = 0;
  const commands = new CommandCenter((topic, payload) => {
    if (broker) sent.push({ topic, settings: JSON.parse(payload).payload.arguments.settings });
    return broker;
  }, 1_000_000, () => `order-${(next += 1)}`);
  const alerts = new RdsAlerts(commands, folder);
  const send = async (settings: string, nowMs: number, role = "admin", confirmed = true): Promise<string> => {
    const keys = alerts.check("rds-1", settings, role, confirmed);
    if ("status" in keys) return keys.error;
    const command = commands.send("rds-1", "rds.apply", { settings }, 30_000, "ana", nowMs);
    assert.ok(typeof command !== "string");
    await alerts.sent("rds-1", settings, keys as AlertKeys, command, "ana", nowMs);
    return "sent";
  };
  return { alerts, commands, sent, send, broker: (up: boolean) => (broker = up) };
}

test("both are off from the factory, and switching an alarm off is always possible", async () => {
  const { alerts, send } = world();
  assert.deepEqual(alerts.state, { tmc: false, ews: false, operator_start: false });
  assert.equal(await send(`${HEAD}tmc=1\ntmc_ltn=1\n`, 0), "tmc_disabled");
  assert.equal(await send(ALARM, 0), "ews_disabled");
  assert.equal(await send(`${HEAD}ews=1\n`, 0), "ews_disabled");
  assert.equal(await send(`${HEAD}ews=1\news_alarm=off\n`, 0), "sent");
  assert.equal(await send(`${HEAD}tmc=0\n`, 0), "sent");
  assert.equal(parseAlertSwitches({}), null);
  assert.equal(parseAlertSwitches({ ews: "on" }), null);
});

test("an alarm needs a technician and a confirmation, and nothing ends it without saying so", async () => {
  const { alerts, send } = world();
  await alerts.change({ ews: true });
  assert.equal(await send(ALARM, 0, "operator"), "forbidden");
  assert.equal(await send(ALARM, 0, "technician", false), "not_confirmed");
  assert.equal(await send(ALARM, 1000, "technician"), "sent");
  assert.deepEqual(alerts.active().map((item) => [item.state, item.max_s, item.by, item.answered]), [["alarm", 1800, "ana", false]]);
  assert.equal(await send(HEAD, 2000), "warning_on");
  assert.equal(await send(`${HEAD}ews=1\news_alarm=test\n`, 3000), "sent");
  assert.equal(await send(`${HEAD}ews_alarm=off\n`, 4000, "operator"), "sent");
  assert.deepEqual(alerts.query(0, 10_000, 10).map((item) => [item.state, item.end_reason, item.ended_by]), [["test", "ended", "ana"], ["alarm", "replaced", "ana"]]);
  assert.equal("settings" in alerts.query(0, 10_000, 1)[0], false);
});

test("an alarm ends at its limit, when the broker can take the order, and never with no limit", async () => {
  const { alerts, send, sent, broker } = world();
  const ended: string[] = [];
  alerts.onEnd = (nodeId) => ended.push(nodeId);
  await alerts.change({ ews: true });
  await send(`${ALARM}ews_max_min=1\n`, 0);
  await alerts.tick(59_999);
  assert.equal(alerts.isOn("rds-1"), true);
  broker(false);
  await alerts.tick(60_000);
  assert.equal(alerts.isOn("rds-1"), true);
  broker(true);
  await alerts.tick(61_000);
  assert.equal(alerts.isOn("rds-1"), false);
  assert.match(sent.at(-1)!.settings, /^ews_alarm=off$/m);
  assert.deepEqual(ended, ["rds-1"]);
  const [entry] = alerts.query(0, 100_000, 1);
  assert.deepEqual([entry.end_reason, entry.ended_by, entry.end_ms], ["expired", LIMIT_ACTOR, 61_000]);
  await send(`${ALARM}ews_max_min=0\n`, 100_000);
  await alerts.tick(100_000_000);
  assert.equal(alerts.isOn("rds-1"), true);
});

test("a refusal of the node ends the warning; a restart of the server keeps it", async (t) => {
  const path = await mkdtemp(join(tmpdir(), "nexuswave-alerts-"));
  t.after(() => rm(path, { recursive: true, force: true }));
  const folder = await DataDir.open(path);
  const { alerts, commands, send } = world(folder);
  await alerts.change({ ews: true });
  await send(ALARM, 0);
  const again = new RdsAlerts(commands, folder);
  await again.load();
  assert.deepEqual([again.state, again.isOn("rds-1")], [{ tmc: false, ews: true, operator_start: false }, true]);
  commands.reply({ msg_type: "node.command.result", source: "rds-1", correlation_id: "order-1", result: "nack", payload: {} } as never, 10);
  await again.tick(20);
  assert.equal(again.query(0, 100, 1)[0].end_reason, "refused");
  assert.equal(await again.end("rds-1", "ana", 30), null);
});

test("a warning a node holds by itself is in the log, and the one the server sent is not written twice", async (t) => {
  const path = await mkdtemp(join(tmpdir(), "nexuswave-alerts-"));
  t.after(() => rm(path, { recursive: true, force: true }));
  const folder = await DataDir.open(path);
  const { alerts, commands, send } = world(folder);
  const alarm = (active: boolean, severity: "warning" | "critical" = "critical", message?: string) =>
    ({ node_id: "rds-1", code: "rds_emergency_warning", severity, active, ...(message === undefined ? {} : { message }) });
  await alerts.heard(alarm(true, "warning", "Test of the emergency warning [simulated]"), 1000);
  await alerts.heard(alarm(true), 2000);
  await alerts.heard(alarm(true), 2500);
  // Not one the server can end: no banner for it.
  assert.deepEqual(alerts.active(), []);
  assert.equal(await alerts.end("rds-1", "ana", 2600), null);
  const again = new RdsAlerts(commands, folder);
  await again.load();
  await again.heard(alarm(false), 3000);
  assert.deepEqual(again.query(0, 10_000, 10).map((item) => [item.state, item.by, item.end_reason, item.ended_by, item.simulated]),
    [["alarm", "rds-1", "ended", "rds-1", false], ["test", "rds-1", "replaced", "rds-1", true]]);
  assert.equal("node_held" in again.query(0, 10_000, 1)[0], false);
  await alerts.change({ ews: true });
  await send(ALARM, 4000);
  await alerts.heard(alarm(true), 4100);
  assert.equal(alerts.query(3500, 10_000, 10).filter((item) => item.end_ms === undefined).length, 1);
  assert.equal(alerts.active()[0].by, "ana");
});

test("settings sent from here close the warning the node held", async () => {
  const { alerts, send } = world();
  await alerts.heard({ node_id: "rds-1", code: "rds_emergency_warning", severity: "critical", active: true }, 0);
  assert.equal(await send(`${HEAD}ews_alarm=off\n`, 1000), "sent");
  assert.deepEqual(alerts.query(0, 10_000, 10).map((item) => [item.end_reason, item.ended_by]), [["ended", "ana"]]);
});

test("the ranges of the keys are those of the engine", () => {
  const code = (more: string) => {
    const read = readAlertKeys(HEAD + more);
    return "error" in read ? read.error : "ok";
  };
  assert.equal(code("tmc=1\ntmc_ltn=17\ntmc_provider=ROADS\ntmc_message=12345:101:+1:0:0\ntmc_message=2000:201:-2:3:1:3=17\n"), "ok");
  for (const bad of ["tmc=1\n", "tmc_gap=4\n", "tmc_repeat=0\n", "tmc_scope=NN\n", "tmc_sid=64\n", "tmc_provider=NINE CHAR\n", "tmc_x=1\n", "tmc=1\ntmc=1\n"]) {
    assert.equal(code(bad), "tmc_invalid", bad);
  }
  for (const bad of ["0:101:+0:0:0", "1:2048:+0:0:0", "1:101:+8:0:0", "1:101:+0:0:0:12=1", "1:101:+0:0:0:3=32", "1:101:0:0:0", `1:101:+0:0:0${":10=1".repeat(6)}`]) {
    assert.equal(code(`tmc_message=${bad}\n`), "tmc_message_invalid", bad);
  }
  for (const bad of ["ews_alarm=on\n", "ews_id=12\n", "ews_message=20:0000:0000\n", "ews_max_min=-1\n", "ews_max_min=1441\n", "ews_alarm=alarm\n"]) {
    assert.equal(code(bad), "ews_invalid", bad);
  }
});

test("the texts the server composes never start an alarm and leave out what is off", () => {
  const settings = `${HEAD}tmc=1\news=1\news_alarm=alarm\n`;
  assert.equal(forLive(settings, { tmc: false, ews: false }), HEAD);
  assert.equal(forLive(settings, { tmc: true, ews: true }), `${HEAD}tmc=1\news=1\n`);
  assert.equal(withAlarmOff(ALARM), `${HEAD}ews=1\news_alarm=off\n`);
  assert.equal(parseProgramme({ ...emptyProgramme(), settings: ALARM }), null);
  assert.notEqual(parseProgramme({ ...emptyProgramme(), settings: `${HEAD}ews=1\news_alarm=off\n` }), null);
});

test("an operator starts an alarm only while the server allows it, with the same confirmation and record", async () => {
  const { alerts, send } = world();
  await alerts.change({ ews: true, operator_start: true });
  assert.equal(await send(ALARM, 0, "operator", false), "not_confirmed");
  assert.equal(await send(ALARM, 1000, "operator"), "sent");
  assert.equal(alerts.query(0, 10_000, 1)[0].state, "alarm");
  await alerts.change({ operator_start: false });
  assert.equal(await send(ALARM, 2000, "operator"), "forbidden");
});

test("the alarm message of a node reaches the emission log", async (t) => {
  const app = createApp(new NodeRegistry(), "ingest-token");
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => void server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const send = (active: boolean) => fetch(`${base}/api/v1/messages`, {
    method: "POST", headers: { authorization: "Bearer ingest-token", "content-type": "application/json" },
    body: JSON.stringify({ schema_version: "0.0.1", msg_type: "node.alarm.event", msg_id: "1", timestamp_ms: 1, source: "rds-1",
      payload: { code: "rds_emergency_warning", severity: "critical", active } }),
  });
  const warnings = async () => ((await (await fetch(`${base}/api/v1/emission`)).json()) as { warnings: Record<string, unknown>[] }).warnings;
  assert.equal((await send(true)).status, 202);
  assert.equal((await send(true)).status, 202);
  assert.deepEqual((await warnings()).map((item) => [item.node_id, item.by, item.state, item.end_ms]), [["rds-1", "rds-1", "alarm", undefined]]);
  assert.equal((await send(false)).status, 202);
  assert.equal((await warnings())[0].end_reason, "ended");
});
