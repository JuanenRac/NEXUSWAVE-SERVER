// NEXUSWAVE-SERVER - tests of the alarms and of the orders to nodes.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { AuditLog } from "../src/accounts/audit";
import { Sessions } from "../src/accounts/sessions";
import type { Users } from "../src/accounts/users";
import { createApp } from "../src/app";
import { noChain } from "../src/chain";
import type { Envelope } from "../src/contracts";
import { FailureLimiter } from "../src/limiter";
import { AlarmStore, parseAlarm } from "../src/monitoring/alarms";
import { CommandCenter, commandTopic } from "../src/monitoring/commands";
import { ReadGuard } from "../src/access";
import { NodeRegistry } from "../src/registry";
import { problems } from "./contract_check";

const message = (msg_type: Envelope["msg_type"], payload: Record<string, unknown>, extra: Partial<Envelope> = {}): Envelope => ({
  schema_version: "0.0.1", msg_type, msg_id: "m1", timestamp_ms: 1, source: "monitoring", payload, ...extra,
});
const silence = (active: boolean, severity = "critical") => ({ code: "level_silence", severity, active, node_id: "mpx-1" });
const alarmOf = (payload: Record<string, unknown>) => parseAlarm(message("node.alarm.event", payload))!;

test("an alarm names the node in node_id or is about its sender, and anything else in it is refused", () => {
  assert.equal(alarmOf(silence(true)).node_id, "mpx-1");
  assert.equal(alarmOf({ code: "a", severity: "info", active: true }).node_id, "monitoring");
  for (const payload of [{}, { ...silence(true), extra: 1 }, { ...silence(true), severity: "bad" }, { ...silence(true), code: "A b" },
    { ...silence(true), active: "yes" }, { ...silence(true), node_id: "X" }, { ...silence(true), message: "x".repeat(257) }]) {
    assert.equal(parseAlarm(message("node.alarm.event", payload)), null, JSON.stringify(payload));
  }
});

test("an alarm is raised once, escalates, is acknowledged and is cleared", () => {
  const store = new AlarmStore();
  assert.equal(store.apply(alarmOf(silence(false)), 1), false);
  assert.equal(store.apply(alarmOf(silence(true, "warning")), 10), true);
  assert.equal(store.apply(alarmOf(silence(true, "warning")), 20), false);
  assert.equal(store.acknowledge("mpx-1", "level_silence", "ana", 30)?.acknowledged, true);
  store.apply(alarmOf(silence(true, "warning")), 31);
  assert.equal(store.list().active[0].acknowledged_by, "ana");
  store.apply(alarmOf(silence(true, "critical")), 40);
  assert.equal(store.list().active[0].acknowledged, false);
  assert.equal(store.list().active[0].since_ms, 10);
  assert.equal(store.apply(alarmOf(silence(false)), 50), true);
  assert.deepEqual(store.list().active, []);
  assert.deepEqual(store.list().history.map((entry) => entry.kind), ["cleared", "raised", "acknowledged", "raised"]);
  assert.equal(store.acknowledge("mpx-1", "level_silence", "ana", 60), null);
});

test("what is stored comes back and what is not valid is left out", () => {
  const first = new AlarmStore();
  first.apply(alarmOf(silence(true)), 5);
  const second = new AlarmStore();
  second.restore(JSON.parse(JSON.stringify(first.list())));
  assert.deepEqual(second.list(), first.list());
  second.restore({ active: [{ node_id: "X" }, null], history: [{ kind: "other" }] });
  assert.deepEqual(second.list(), { active: [], history: [] });
  second.restore(null);
  assert.deepEqual(second.list(), { active: [], history: [] });
});

const reply = (result: Envelope["result"], source = "mpx-1", payload: Record<string, unknown> = {}) =>
  message("node.command.result", payload, { source, correlation_id: "r1", result });
const center = (sent: [string, string][] = []) => new CommandCenter((topic, text) => (sent.push([topic, text]), true), 5000, () => "r1");

test("an order is published for its node and follows the answers of that node only", () => {
  const sent: [string, string][] = [];
  const commands = center(sent);
  commands.send("mpx-1", "identify", undefined, 30_000, "ana", 1000);
  assert.equal(sent[0][0], commandTopic("mpx-1"));
  const published = JSON.parse(sent[0][1]);
  assert.equal(published.msg_id, published.payload.request_id);
  assert.equal(published.destination, "mpx-1");
  assert.equal(published.expires_ms, 31_000);
  assert.equal(commands.reply(reply("ack", "other-node"), 1100), false);
  assert.equal(commands.reply(reply("ack"), 1100), true);
  assert.equal(commands.reply(reply("nack"), 1200), false);
  assert.equal(commands.reply(reply("done"), 1300), true);
  assert.equal(commands.reply(reply("failed"), 1400), false);
  assert.equal(commands.list(1500)[0].status, "done");
});

test("NACK, no answer in time and work not finished are told apart", () => {
  const rejected = center();
  rejected.send("mpx-1", "identify", undefined, 30_000, "ana", 0);
  rejected.reply(reply("nack", "mpx-1", { reason: "busy" }), 10);
  assert.deepEqual([rejected.list(20)[0].status, rejected.list(20)[0].reason], ["rejected", "busy"]);

  const silent = center();
  silent.send("mpx-1", "identify", undefined, 30_000, "ana", 0);
  assert.equal(silent.list(4999)[0].status, "sent");
  assert.equal(silent.reply(reply("ack"), 5000), false);
  assert.deepEqual([silent.list(5000)[0].status, silent.list(5000)[0].reason], ["timed_out", "no_answer"]);

  const slow = center();
  slow.send("mpx-1", "restart", undefined, 10_000, "ana", 0);
  slow.reply(reply("ack"), 100);
  assert.equal(slow.list(9999)[0].status, "acknowledged");
  assert.deepEqual([slow.list(10_000)[0].status, slow.list(10_000)[0].reason], ["timed_out", "not_finished"]);

  assert.equal(new CommandCenter(() => false).send("mpx-1", "identify", undefined, 1000, "ana", 0), "no_broker");
});

const TOKEN = "t".repeat(32);
const ADMIN = "a".repeat(32);
const schema = (name: string) => ({ $ref: `#/components/schemas/${name}` });

async function serve(publish: (topic: string, payload: string) => boolean) {
  const monitoring = { alarms: new AlarmStore(), commands: new CommandCenter(publish) };
  const app = createApp(new NodeRegistry(), TOKEN, () => {}, noChain, new FailureLimiter(), new ReadGuard(), { adminToken: ADMIN, backend: null },
    { users: null, sessions: new Sessions(), audit: new AuditLog() }, () => {}, undefined, monitoring);
  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call = async (method: string, path: string, body?: unknown, token: string | null = ADMIN) => {
    const response = await fetch(base + path, { method, headers: { "content-type": "application/json", ...(token === null ? {} : { authorization: `Bearer ${token}` }) }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, body: (await response.json()) as any };
  };
  return { call, close: () => server.close() };
}

test("an alarm sent over HTTP is listed, acknowledged and answered as the contract says", async () => {
  const { call, close } = await serve(() => true);
  try {
    assert.equal((await call("POST", "/api/v1/messages", message("node.alarm.event", { code: "x" }), TOKEN)).status, 400);
    assert.equal((await call("POST", "/api/v1/messages", message("node.alarm.event", silence(true)), TOKEN)).status, 202);
    assert.equal((await call("POST", "/api/v1/alarms/acknowledge", { node_id: "mpx-1", code: "level_silence" }, null)).status, 401);
    assert.equal((await call("POST", "/api/v1/alarms/acknowledge", { node_id: "mpx-1", code: "other" })).status, 404);
    assert.equal((await call("POST", "/api/v1/alarms/acknowledge", { node_id: "mpx-1" })).status, 400);
    const acknowledged = await call("POST", "/api/v1/alarms/acknowledge", { node_id: "mpx-1", code: "level_silence" });
    assert.equal(acknowledged.status, 200);
    assert.deepEqual(problems(acknowledged.body, schema("AlarmState"), "alarm"), []);
    const list = await call("GET", "/api/v1/alarms");
    assert.deepEqual(problems(list.body, schema("AlarmList"), "alarms"), []);
    assert.equal(list.body.active[0].acknowledged, true);
  } finally {
    close();
  }
});

test("orders need a role, a known name and a confirmation for RF; the answer of the node is followed", async () => {
  const sent: string[] = [];
  const { call, close } = await serve((_topic, payload) => (sent.push(payload), true));
  const path = "/api/v1/nodes/mpx-1/commands";
  try {
    assert.equal((await call("POST", path, { name: "identify" }, null)).status, 401);
    for (const body of [{ name: "rm" }, { name: "identify", timeout_ms: 1 }, { name: "identify", arguments: 1 }, { name: "identify", other: 1 }, {}]) {
      assert.equal((await call("POST", path, body)).status, 400, JSON.stringify(body));
    }
    for (const body of [{ name: "transmitter.start" }, { name: "transmitter.start", confirm: false }]) {
      assert.equal((await call("POST", path, body)).body.error, "not_confirmed");
    }
    assert.equal(sent.length, 0);
    const accepted = await call("POST", path, { name: "transmitter.start", confirm: true });
    assert.equal(accepted.status, 202);
    assert.deepEqual(problems(accepted.body, schema("CommandState"), "command"), []);
    const answer = message("node.command.result", {}, { source: "mpx-1", correlation_id: accepted.body.request_id, result: "ack" });
    assert.equal((await call("POST", "/api/v1/messages", answer, TOKEN)).status, 202);
    const list = await call("GET", "/api/v1/commands");
    assert.deepEqual(problems(list.body, schema("CommandList"), "commands"), []);
    assert.equal(list.body.commands[0].status, "acknowledged");
  } finally {
    close();
  }
});

test("an operator may identify and stop or start a transmitter, but only an administrator or a technician restarts", async () => {
  const sent: string[] = [];
  const sessions = new Sessions();
  const byName = new Map(["admin", "technician", "operator"].map((role) => [role, { name: role, role }]));
  const users = { get: (name: string) => byName.get(name), admins: () => 1 } as unknown as Users;
  const audit = new AuditLog();
  const monitoring = { alarms: new AlarmStore(), commands: new CommandCenter((_topic, payload) => (sent.push(payload), true)) };
  const app = createApp(new NodeRegistry(), TOKEN, () => {}, noChain, new FailureLimiter(), new ReadGuard(), { adminToken: ADMIN, backend: null },
    { users, sessions, audit }, () => {}, undefined, monitoring);
  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/nodes/mpx-1/commands`;
  const order = async (token: string, body: unknown) =>
    (await fetch(url, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify(body) })).status;
  try {
    const operator = sessions.create("operator");
    assert.equal(await order(operator, { name: "restart" }), 403);
    assert.equal(sent.length, 0);
    assert.equal((await audit.read(1))[0].action, "refused command restart");
    assert.equal(await order(operator, { name: "identify" }), 202);
    assert.equal(await order(operator, { name: "transmitter.start", confirm: true }), 202);
    assert.equal(await order(operator, { name: "transmitter.stop" }), 202);
    assert.equal(await order(sessions.create("technician"), { name: "restart" }), 202);
    assert.equal(await order(sessions.create("admin"), { name: "restart" }), 202);
    assert.equal(await order(ADMIN, { name: "restart" }), 202);
    assert.equal(sent.length, 6);
  } finally {
    server.close();
  }
});

test("without a broker an order is not taken", async () => {
  const { call, close } = await serve(() => false);
  try {
    const answer = await call("POST", "/api/v1/nodes/mpx-1/commands", { name: "identify" });
    assert.deepEqual([answer.status, answer.body.error], [503, "no_broker"]);
  } finally {
    close();
  }
});

test("the RDS settings of a station are sent to its node and followed like any order", async () => {
  const sent: [string, string][] = [];
  const { call, close } = await serve((topic, payload) => (sent.push([topic, payload]), true));
  const path = "/api/v1/nodes/rds-1/rds";
  const settings = "nexuswave-rds=1\npi=C201\nps=NEXUS\n";
  try {
    assert.equal((await call("POST", path, { settings }, null)).status, 401);
    const wrong = [
      {}, { settings: 1 }, { settings: "" }, { settings: "pi=C201\n" }, { settings: `${settings}ps=\u0000` },
      { settings: `${settings}${"x".repeat(8192)}` }, { settings, confirm: "yes" }, { settings, timeout_ms: 1 },
    ];
    for (const body of wrong) assert.equal((await call("POST", path, body)).status, 400, JSON.stringify(body).slice(0, 60));
    assert.equal((await call("POST", "/api/v1/nodes/Bad/rds", { settings })).status, 400);
    // The route of orders does not take this one, so the text is never sent unchecked.
    assert.equal((await call("POST", "/api/v1/nodes/rds-1/commands", { name: "rds.apply", arguments: { settings } })).status, 400);
    assert.equal(sent.length, 0);

    const accepted = await call("POST", path, { settings });
    assert.equal(accepted.status, 202);
    assert.deepEqual(problems(accepted.body, schema("CommandState"), "command"), []);
    assert.equal(sent[0][0], commandTopic("rds-1"));
    const order = JSON.parse(sent[0][1]);
    assert.deepEqual([order.msg_type, order.destination, order.payload.name], ["node.command", "rds-1", "rds.apply"]);
    assert.deepEqual(order.payload.arguments, { settings });
    const answer = message("node.command.result", { reason: "pi_invalid" }, { source: "rds-1", correlation_id: accepted.body.request_id, result: "nack" });
    assert.equal((await call("POST", "/api/v1/messages", answer, TOKEN)).status, 202);
    const list = await call("GET", "/api/v1/commands");
    assert.deepEqual(problems(list.body, schema("CommandList"), "commands"), []);
    assert.deepEqual([list.body.commands[0].name, list.body.commands[0].status, list.body.commands[0].reason], ["rds.apply", "rejected", "pi_invalid"]);
  } finally {
    close();
  }
});

test("the keys of the live inputs, free groups and timetable reach the node as written", async () => {
  const sent: string[] = [];
  const { call, close } = await serve((_topic, payload) => (sent.push(payload), true));
  const settings = [
    "nexuswave-rds=1", "pi=C201", "sequence=0A,8A,0A", "schedule=1", "uecp=1", "uecp_allow=192.168.1.20", "now_playing=1", "now_playing_format={artist} - {title}",
    "free_group=8A:1F:1234:ABCD", "oda=12A:CD46:0000", "slot.days=12345", "slot.from=07:00", "slot.to=10:00", "slot.radiotext=Morning",
  ].join("\n") + "\n";
  try {
    assert.equal((await call("POST", "/api/v1/nodes/rds-1/rds", { settings })).status, 202);
    assert.deepEqual(JSON.parse(sent[0]).payload.arguments, { settings });
  } finally {
    close();
  }
});

test("without a broker the RDS settings are not taken", async () => {
  const { call, close } = await serve(() => false);
  try {
    const answer = await call("POST", "/api/v1/nodes/rds-1/rds", { settings: "nexuswave-rds=1\n" });
    assert.deepEqual([answer.status, answer.body.error], [503, "no_broker"]);
  } finally {
    close();
  }
});
