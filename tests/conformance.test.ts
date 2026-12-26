// NEXUSWAVE-SERVER - the running server against the contract: every operation is called, and each status and body it answers
// has to be one the contract declares. Also who may call what (x-nexuswave-roles) and the limits. Loopback and a temporary
// folder; the update machine is the simulator and the broker is a list.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import assert from "node:assert/strict";
import { X509Certificate } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { ReadGuard } from "../src/access";
import { AuditLog } from "../src/accounts/audit";
import { signedIn, type Accounts } from "../src/accounts/guard";
import { Sessions } from "../src/accounts/sessions";
import { codeAt, STEP_S } from "../src/accounts/totp";
import { ROLES, Users, type Role } from "../src/accounts/users";
import { createApp } from "../src/app";
import { simulatedAutomation } from "../src/automation/engine";
import { simulatedRedundancy, SIMULATED_CHAIN_ID } from "../src/redundancy/source";
import { simulatedChainFrom } from "../src/chain";
import { loadConfig, publicSettings } from "../src/config";
import { FailureLimiter, RequestLimiter } from "../src/limiter";
import { SIGNATURE_HEADER } from "../src/maintenance/service";
import { AlarmStore } from "../src/monitoring/alarms";
import { CommandCenter } from "../src/monitoring/commands";
import { NodeRegistry } from "../src/registry";
import { PairingControl } from "../src/pairing/control";
import { DataDir } from "../src/storage";
import { Logbook } from "../src/system/logbook";
import { simulatedEngine } from "../src/update/simulator";
import { simulatedSystem } from "../src/maintenance/system";
import { simulatedFirmware } from "../src/nodeFirmware/service";
import { problems, type Schema } from "./contract_check";

interface Operation {
  security?: Record<string, unknown>[];
  deprecated?: boolean;
  requestBody?: { content: Record<string, unknown> };
  responses: Record<string, { content?: { "application/json"?: { schema: Schema } } }>;
  "x-nexuswave-roles"?: Role[];
}

const contract = JSON.parse(
  await readFile(fileURLToPath(new URL("../docs/contract/nexuswave-server.openapi.json", import.meta.url)), "utf8"),
) as { paths: Record<string, Record<string, Operation>> };
const operations = Object.entries(contract.paths).flatMap(([path, item]) =>
  Object.entries(item).map(([method, operation]) => ({ name: `${method.toUpperCase()} ${path}`, method: method.toUpperCase(), path, operation })),
);

const INGEST = "i".repeat(32);
const READ = "r".repeat(32);
const ADMIN = "a".repeat(32);
const PASSWORD = "correct horse battery";

interface Options {
  auth?: string | null;
  body?: unknown;
  /** A body sent as it is. */
  raw?: string | Uint8Array<ArrayBuffer>;
  type?: string;
  headers?: Record<string, string>;
  params?: Record<string, string>;
  query?: string;
}

type Reply = { status: number; body: any };

/** Everything a server keeps, shared by the apps of one scenario; each app has its own counts of failed attempts. */
async function world(t: { after: (work: () => Promise<void>) => void }) {
  const folder = await mkdtemp(join(tmpdir(), "nexuswave-conformance-"));
  const data = await DataDir.open(join(folder, "data"));
  const accounts: Accounts = { users: await Users.open(data), sessions: new Sessions(), audit: new AuditLog(data.file("audit.jsonl")) };
  // Refusals are written to the audit log without the request waiting for it: the folder goes once that has ended.
  t.after(async () => {
    await Promise.all([accounts.audit.flush(), data.flush()]);
    await rm(folder, { recursive: true, force: true });
  });
  const { engine, release } = await simulatedEngine(join(folder, "machine"));
  const registry = new NodeRegistry();
  const alarms = new AlarmStore();
  const commands = new CommandCenter(() => true);
  const logbook = new Logbook();
  logbook.add("info", "started on 192.168.1.20");
  const system = {
    dataDir: data.path,
    logbook,
    health: () => ({ storage: "on" as const, mqtt: "connected" as const, updates: "simulate" as const, restart: true }),
    settings: publicSettings(loadConfig({})),
    restart: () => {},
  };
  return { accounts, engine, release, system_packages: simulatedSystem(), firmware: simulatedFirmware(), registry, alarms, commands, system, redundancy: simulatedRedundancy(), automation: simulatedAutomation(),
    pairing: new PairingControl({ folder: data, defaults: { pairing: true, discovery: false } }) };
}

type World = Awaited<ReturnType<typeof world>>;

/** A server on loopback, and a call that checks every answer against the contract. */
async function start(state: World | null, succeeded = new Set<string>(), requests = new RequestLimiter()) {
  const reads = new ReadGuard(READ, new FailureLimiter(), (header) => state !== null && signedIn(state.accounts, header) !== null);
  const app = state === null
    ? createApp(new NodeRegistry(), null, undefined, undefined, undefined, reads, undefined, undefined, undefined, undefined, undefined, requests)
    : createApp(
        state.registry, INGEST, undefined, simulatedChainFrom(0), new FailureLimiter(), reads,
        { adminToken: ADMIN, backend: state.engine, system: state.system_packages, nodeFirmware: state.firmware, limiter: new FailureLimiter() }, state.accounts, undefined, state.system,
        { alarms: state.alarms, commands: state.commands }, requests, state.redundancy, undefined,
        { engine: state.automation, save: () => {} },
        undefined, undefined, undefined, undefined, undefined, undefined, state.pairing,
      );
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const call = async (name: string, options: Options = {}): Promise<Reply> => {
    const found = operations.find((item) => item.name === name);
    assert.ok(found, `${name} is not in the contract`);
    const path = found.path.replace(/\{(\w+)\}/g, (_all, key: string) => encodeURIComponent(options.params?.[key] ?? "nobody"));
    const headers: Record<string, string> = { connection: "close", ...options.headers };
    if (options.auth) headers.authorization = `Bearer ${options.auth}`;
    const json = options.body !== undefined ? JSON.stringify(options.body) : undefined;
    const body = options.raw ?? json;
    if (body !== undefined) headers["content-type"] = options.type ?? "application/json";
    const reply = await fetch(base + path + (options.query ?? ""), { method: found.method, headers, body });
    const status = String(reply.status);
    const declared = found.operation.responses[status];
    const answer = (await reply.json()) as unknown;
    assert.ok(declared, `${name} answered ${status} ${JSON.stringify(answer)}, which the contract does not declare`);
    const schema = declared.content?.["application/json"]?.schema;
    assert.ok(schema, `${name} ${status} has no schema`);
    assert.deepEqual(problems(answer, schema, `${name} ${status}`), []);
    if (reply.status === 429) assert.ok(Number(reply.headers.get("retry-after")) >= 1, `${name}: 429 without Retry-After`);
    if (found.operation.deprecated === true) assert.ok(reply.headers.get("deprecation"), `${name}: no Deprecation header`);
    if (reply.ok) succeeded.add(name);
    return { status: reply.status, body: answer };
  };
  const close = (): void => {
    server.closeAllConnections();
    server.close();
  };
  return { call, close };
}

type Call = Awaited<ReturnType<typeof start>>["call"];

async function signIn(call: Call, name: string, code?: string): Promise<string> {
  const reply = await call("POST /api/v1/login", { body: { name, password: PASSWORD, ...(code === undefined ? {} : { code }) } });
  assert.equal(reply.status, 200, JSON.stringify(reply.body));
  return reply.body.token as string;
}

async function makeAccounts(call: Call): Promise<void> {
  for (const role of ROLES) {
    assert.equal((await call("POST /api/v1/users", { auth: ADMIN, body: { name: `${role}-1`, password: PASSWORD, role } })).status, 201);
  }
}

const message = (source: string, msg_type: string, payload: unknown, id: string) => ({
  schema_version: "0.0.1", msg_type, msg_id: id, timestamp_ms: 1, source, payload,
});

test("every operation of the contract succeeds with an answer of the declared shape", { timeout: 60_000 }, async (t) => {
  const state = await world(t);
  const succeeded = new Set<string>();
  const { call, close } = await start(state, succeeded);
  t.after(async () => close());

  await call("GET /healthz");
  await makeAccounts(call);
  await call("POST /api/v1/messages", { auth: INGEST, body: message("mpx-1", "state.heartbeat", {}, "1") });
  const alarm = { code: "over_temperature", severity: "warning", active: true, message: "hot" };
  await call("POST /api/v1/messages", { auth: INGEST, body: message("mpx-1", "node.alarm.event", alarm, "2") });
  await call("POST /api/v1/messages", { auth: INGEST, body: {} });
  await call("POST /api/v1/messages", { auth: INGEST, body: message("mpx-1", "audio.mpx.status", { node_id: "mpx-1", metrics: { pilot_percent: 9 }, simulated: true }, "3") });
  await call("GET /api/v1/history", { auth: READ });
  await call("GET /api/v1/history-settings", { auth: READ });
  await call("PUT /api/v1/history-settings", { auth: ADMIN, body: { retention_hours: 12 } });
  assert.equal((await call("PUT /api/v1/history-settings", { auth: ADMIN, body: { retention_hours: 10_000 } })).status, 400);
  await call("GET /api/v1/history/{node_id}", { auth: READ, params: { node_id: "mpx-1" } });
  const paths = { node_id: "mpx-1", metrics: { path_a_up: 1, path_b_up: 0, path_differential_ms: 2.5 }, simulated: true };
  await call("POST /api/v1/messages", { auth: INGEST, body: message("mpx-1", "audio.mpx.status", paths, "4") });
  assert.equal((await call("GET /api/v1/network", { auth: READ })).body.nodes[0].path_down, true);
  assert.equal((await call("PUT /api/v1/network", { auth: ADMIN, body: { path_alarm: false } })).body.path_alarm, false);
  await call("GET /api/v1/notices", { auth: ADMIN });
  await call("PUT /api/v1/notices", { auth: ADMIN, body: { email: { host: "mail.example.org", password: "secret" } } });
  assert.equal((await call("POST /api/v1/notices/test", { auth: ADMIN, body: { channel: "email" } })).body.result, "off");
  await call("POST /api/v1/notices/report", { auth: INGEST, body: { subject: "Report", text: "Ready.", files: [{ name: "daily_2026-01-01.csv", data: "YSxiCg==" }] } });
  await call("GET /api/v1/pairing-settings", { auth: ADMIN });
  await call("PUT /api/v1/pairing-settings", { auth: ADMIN, body: { pairing: true } });
  const pairingCode = (await call("POST /api/v1/pairing/code", { auth: ADMIN, body: { origin: "https://radio.local:18543" } })).body.code as string;
  await call("GET /api/v1/pairing/{code}", { params: { code: pairingCode } });
  assert.equal((await call("GET /api/v1/pairing/{code}", { params: { code: pairingCode } })).status, 404);
  assert.equal((await call("GET /api/v1/history/{node_id}", { auth: READ, params: { node_id: "mpx-1" }, query: "?max_points=1" })).status, 400);
  assert.equal((await call("GET /api/v1/history/{node_id}", { auth: READ })).status, 404);
  for (const read of ["GET /api/v1/info", "GET /api/v1/nodes", "GET /api/v1/chain", "GET /api/v1/alarms"]) await call(read, { auth: READ });

  const admin = await signIn(call, "admin-1");
  await call("POST /api/v1/alarms/acknowledge", { auth: admin, body: { node_id: "mpx-1", code: "over_temperature" } });
  await call("GET /api/v1/alarms", { auth: admin });
  await call("PUT /api/v1/alarm-settings", { auth: admin, body: { message_language: "es" } });
  assert.equal((await call("PUT /api/v1/alarm-settings", { auth: admin, body: { message_language: "xx" } })).status, 400);
  await call("GET /api/v1/alarm-settings", { auth: READ });
  await call("POST /api/v1/messages", { auth: INGEST, body: message("mpx-1", "node.alarm.event", { code: "audio_path_a_down", severity: "warning", active: true, message: "no packets on network path A" }, "a1") });
  await call("GET /api/v1/alarms", { auth: admin, query: "?lang=fr" });
  const order = { name: "identify", arguments: {} };
  await call("POST /api/v1/nodes/{node_id}/commands", { auth: admin, params: { node_id: "mpx-1" }, body: order });
  const rds = { settings: "nexuswave-rds=1\npi=C201\n" };
  await call("POST /api/v1/nodes/{node_id}/rds", { auth: admin, params: { node_id: "rds-1" }, body: rds });
  await call("GET /api/v1/commands", { auth: admin });
  const warning = { settings: "nexuswave-rds=1\npi=C201\news=1\news_alarm=test\n" };
  assert.equal((await call("POST /api/v1/nodes/{node_id}/rds", { auth: admin, params: { node_id: "rds-1" }, body: warning })).body.error, "ews_disabled");
  assert.equal((await call("PUT /api/v1/rds-alerts", { auth: admin, body: { ews: true } })).body.ews, true);
  assert.equal((await call("PUT /api/v1/rds-alerts", { auth: admin, body: {} })).status, 400);
  assert.equal((await call("POST /api/v1/nodes/{node_id}/rds", { auth: admin, params: { node_id: "rds-1" }, body: warning })).body.error, "not_confirmed");
  assert.equal((await call("POST /api/v1/nodes/{node_id}/rds", { auth: admin, params: { node_id: "rds-1" }, body: { ...warning, confirm: true } })).status, 202);
  assert.equal((await call("GET /api/v1/rds-alerts", { auth: READ })).body.active.length, 1);
  assert.equal((await call("GET /api/v1/emission", { auth: READ })).body.warnings[0].state, "test");
  assert.equal((await call("POST /api/v1/nodes/{node_id}/rds-warning/end", { auth: admin, params: { node_id: "rds-1" } })).status, 202);
  assert.equal((await call("POST /api/v1/nodes/{node_id}/rds-warning/end", { auth: admin, params: { node_id: "rds-1" } })).status, 404);

  const chain = { chain_id: SIMULATED_CHAIN_ID };
  assert.equal((await call("GET /api/v1/redundancy", { auth: READ })).body.chains[0].active, "main");
  const selected = await call("POST /api/v1/redundancy/{chain_id}/override", { auth: admin, params: chain, body: { leg: "backup" } });
  assert.deepEqual([selected.body.active, selected.body.mode], ["backup", "manual"]);
  assert.equal((await call("POST /api/v1/redundancy/{chain_id}/override", { auth: admin, params: chain, body: { leg: "both" } })).status, 400);
  assert.equal((await call("POST /api/v1/redundancy/{chain_id}/release", { auth: admin, params: chain })).body.mode, "automatic");
  await call("POST /api/v1/redundancy/{chain_id}/unlock", { auth: admin, params: chain });
  const events = (await call("GET /api/v1/redundancy/{chain_id}/events", { auth: READ, params: chain })).body.events;
  assert.ok(events.some((event: { kind: string }) => event.kind === "override_released"));
  for (const name of ["GET /api/v1/redundancy/{chain_id}/events", "POST /api/v1/redundancy/{chain_id}/release"]) {
    assert.equal((await call(name, { auth: admin })).status, 404, name);
  }

  assert.equal((await call("GET /api/v1/automation", { auth: READ })).body.available, true);
  const schedule = (await call("GET /api/v1/automation/schedule", { auth: READ })).body;
  const entry = { id: "news", name: "News", days: ["mon"], start: "08:00", end: "09:00", source: "reserve", profile: "day" };
  const next = { ...schedule, entries: [entry] };
  assert.equal((await call("PUT /api/v1/automation/schedule", { auth: admin, body: next })).body.revision, 1);
  assert.equal((await call("PUT /api/v1/automation/schedule", { auth: admin, body: next })).status, 409);
  assert.equal((await call("PUT /api/v1/automation/schedule", { auth: admin, body: {} })).status, 400);
  const choice = { source: "reserve", profile: "day", minutes: 5 };
  assert.equal((await call("POST /api/v1/automation/override", { auth: admin, body: choice })).body.mode, "manual");
  assert.equal((await call("POST /api/v1/automation/override", { auth: admin, body: { source: "none", profile: "day" } })).status, 400);
  assert.equal((await call("POST /api/v1/automation/release", { auth: admin })).body.mode, "automatic");
  assert.ok((await call("GET /api/v1/automation/history", { auth: READ })).body.events.length >= 3);
  assert.equal((await call("GET /api/v1/emission", { auth: READ })).body.available, true);
  assert.equal((await call("GET /api/v1/emission", { auth: READ, query: "?limit=0" })).status, 400);

  const node = { node_id: "rds-1" };
  const timetable = {
    enabled: true, max_w: 100, default_w: 10, ramp_s: 0, override: { power_w: 5, until_ms: 1 },
    slots: [{ enabled: true, days: [1], from: "08:00", to: "20:00", priority: 1, power_w: 50 }],
  };
  await call("PUT /api/v1/nodes/{node_id}/power-schedule", { auth: admin, params: node, body: timetable });
  await call("GET /api/v1/nodes/{node_id}/power-schedule", { auth: READ, params: node });
  // A node with a report, so that the status carries it.
  const reading = {
    schema_version: "0.0.1", msg_type: "transmitter.status", msg_id: "tx-report", timestamp_ms: 1, source: "rds-1",
    payload: { node_id: "rds-1", simulated: true, metrics: { forward_power_w: 5, fault_active: 1 } },
  };
  assert.equal((await call("POST /api/v1/messages", { auth: INGEST, body: reading })).status, 202);
  assert.equal((await call("GET /api/v1/nodes/{node_id}/power-schedule", { auth: READ, params: node })).body.reason, "fault");
  await call("POST /api/v1/nodes/{node_id}/power", { auth: admin, params: node, body: { power_w: 10 } });
  await call("POST /api/v1/nodes/{node_id}/power", { auth: admin, params: node, body: { power_w: 0 } });
  await call("POST /api/v1/nodes/{node_id}/power", { auth: admin, params: node, body: {} });
  assert.equal((await call("GET /api/v1/emission/settings", { auth: READ })).body.silence_log, true);
  await call("PUT /api/v1/emission/settings", { auth: admin, body: { silence_log: false } });
  await call("PUT /api/v1/emission/settings", { auth: admin, body: {} });
  const programme = {
    enabled: true, off: [], settings: "nexuswave-rds=1\npi=E2C1\n", language: "es", frequency_mhz: 101.5, override: null, delay_s: 0,
    text_case: "keep", replace: [{ find: "a", with: "b" }],
    radiotext: [{ text: "hello", by: "count", amount: 2, every: 1, enabled: true }],
    ps: [{ enabled: true, text: "{freq_fm}", seconds: 5, align: "center" }],
    sources: [{ id: "hook", enabled: true, type: "webhook", priority: 0, rt_template: "{title}", refresh_s: 10, max_age_s: 60, blocked: [] }],
    interrupts: [{ enabled: false, from: "10:00", to: "11:00", days: [1], radiotext: "news" }],
    slots: [{ name: "night", enabled: true, days: [], from: "22:00", to: "06:00", priority: 1, ps: [], radiotext: [], sources: [] }],
  };
  await call("PUT /api/v1/nodes/{node_id}/rds-live", { auth: admin, params: node, body: programme });
  await call("POST /api/v1/nodes/{node_id}/rds-live/sources/{source_id}/value", { auth: admin, params: { ...node, source_id: "hook" }, body: { title: "Song" } });
  await call("GET /api/v1/nodes/{node_id}/rds-live", { auth: admin, params: node });
  await call("POST /api/v1/rds-live/preview", { auth: admin, body: { at_ms: 1_800_000_000_000, programme } });
  await call("POST /api/v1/rds-sources/test", { auth: admin, body: { source: programme.sources[0] } });

  await call("GET /api/v1/users", { auth: admin });
  await call("PATCH /api/v1/users/{name}", { auth: admin, params: { name: "observer-1" }, body: { role: "observer" } });
  await call("GET /api/v1/audit", { auth: admin, query: "?limit=1000" });
  await call("GET /api/v1/system", { auth: admin });
  await call("GET /api/v1/system/logs", { auth: admin, query: "?limit=10" });
  await call("GET /api/v1/system/diagnostics", { auth: admin });
  await call("POST /api/v1/system/restart", { auth: admin, body: { confirm: "restart" } });

  await call("GET /api/v1/me", { auth: admin });
  await call("POST /api/v1/me/password", { auth: admin, body: { current: PASSWORD, password: PASSWORD } });
  const secret = (await call("POST /api/v1/me/2fa", { auth: admin, body: { password: PASSWORD } })).body.secret as string;
  const step = () => Math.floor(Date.now() / 1000 / STEP_S);
  await call("POST /api/v1/me/2fa/confirm", { auth: admin, body: { code: codeAt(secret, step()) } });
  await call("POST /api/v1/me/2fa/recovery", { auth: admin, body: { password: PASSWORD } });
  await call("GET /api/v1/me", { auth: admin });
  // A second session, with the next code: a code is not taken twice.
  const second = await signIn(call, "admin-1", codeAt(secret, step() + 1));
  await call("POST /api/v1/logout", { auth: second });
  await call("POST /api/v1/me/2fa/disable", { auth: admin, body: { password: PASSWORD } });

  const passphrase = "a passphrase of this test";
  const backup = (await call("POST /api/v1/backup", { auth: admin, body: { passphrase } })).body;
  await call("DELETE /api/v1/users/{name}", { auth: admin, params: { name: "observer-1" } });
  await call("POST /api/v1/restore", { auth: admin, body: { passphrase, backup, confirm: "restore" } });

  const upload = state.release("server", "0.0.2");
  await call("GET /api/v1/update", { auth: ADMIN });
  await call("POST /api/v1/update/package", {
    auth: ADMIN, query: "?component=server", raw: new Uint8Array(upload.archive), type: "application/octet-stream",
    headers: { [SIGNATURE_HEADER]: Buffer.from(upload.signature).toString("base64") },
  });
  assert.equal((await call("GET /api/v1/update", { auth: ADMIN })).body.plan.source, "package");
  const plan = (await call("POST /api/v1/update/check", { auth: ADMIN, body: { component: "studio" } })).body.plan;
  await call("POST /api/v1/update/apply", { auth: ADMIN, body: { plan: plan.id, confirm: "studio" } });
  await state.engine.finished;
  assert.equal((await call("GET /api/v1/update", { auth: ADMIN })).body.job.state, "done");
  await call("POST /api/v1/update/rollback", { auth: ADMIN, body: { component: "studio", confirm: "studio" } });
  await state.engine.finished;
  assert.equal((await call("GET /api/v1/update", { auth: ADMIN })).body.history.length, 2);

  await call("GET /api/v1/update/system", { auth: ADMIN });
  await call("POST /api/v1/update/system/check", { auth: ADMIN });
  await state.system_packages.finished;
  const listed = (await call("GET /api/v1/update/system", { auth: ADMIN })).body.report;
  assert.equal(listed.packages.length, 1);
  await call("POST /api/v1/update/system/upgrade", { auth: ADMIN, body: { digest: listed.digest, confirm: "system" } });
  await state.system_packages.finished;
  assert.equal((await call("GET /api/v1/update/system", { auth: ADMIN })).body.report.state, "done");

  const image = Buffer.from("simulated node image");
  // A certificate of nobody, made for tests only; nothing is connected to here.
  const certificate = `-----BEGIN CERTIFICATE-----
MIIBRTCB7aADAgECAhQhgAzCZgTuGR1su7DwY1QVH605kjAKBggqhkjOPQQDAjAR
MQ8wDQYDVQQDDAZub2JvZHkwIBcNMjYxMjI2MTEwOTU2WhgPMjA3NjA0MDcxMTA5
NTZaMBExDzANBgNVBAMMBm5vYm9keTBZMBMGByqGSM49AgEGCCqGSM49AwEHA0IA
BIi6DpLcwpNlRuKEwpnJlf0pf/eX4f+sa2RAjX8wrhYHRxy7o+ib49ag4I4g0JSp
OOD1mx7JPNrqlahmhJ8CJHujITAfMB0GA1UdDgQWBBRdikeKPTT/0ukweMThN4n9
i1+r4DAKBggqhkjOPQQDAgNHADBEAiAy99dF00PI5ATV5UsUunRDjKMLtxM54KfI
wzbQdclyFAIgNkdJwr3nj/gj5dtFSDuo9WJJN2MBQncVtFPG8LGPcL4=
-----END CERTIFICATE-----`;
  const toNode = { node_id: "rds-1", confirm: "rds-1", host: "192.168.1.50", fingerprint: new X509Certificate(certificate).fingerprint256, certificate, password: "a panel password" };
  const staged = (await call("GET /api/v1/node-firmware", { auth: ADMIN })).body.plan;
  await call("POST /api/v1/node-firmware/send", { auth: ADMIN, body: { plan: staged.id, ...toNode } });
  await state.firmware.finished;
  assert.equal((await call("GET /api/v1/node-firmware", { auth: ADMIN })).body.job.state, "done");
  // The simulator signs with a key of its own, so the upload is tried with the signature it made.
  await call("POST /api/v1/node-firmware/image", {
    auth: ADMIN, raw: new Uint8Array(image), type: "application/octet-stream",
    headers: { [SIGNATURE_HEADER]: Buffer.from(state.firmware.stagedSignature()!).toString("base64") },
  });

  assert.deepEqual(operations.map((item) => item.name).filter((name) => !succeeded.has(name)), []);
});

/** A body that changes nothing, or as little as can be, for whoever is let in. */
const HARMLESS: Record<string, unknown> = {
  "POST /api/v1/me/2fa": { password: PASSWORD },
  "POST /api/v1/me/2fa/confirm": { code: "000000" },
  "POST /api/v1/me/2fa/recovery": { password: PASSWORD },
  "POST /api/v1/me/2fa/disable": { password: PASSWORD },
};

test("each operation lets in exactly the roles and tokens the contract says", { timeout: 120_000 }, async (t) => {
  const state = await world(t);
  const setup = await start(state);
  await makeAccounts(setup.call);
  const sessions = {} as Record<Role, string>;
  for (const role of ROLES) sessions[role] = await signIn(setup.call, `${role}-1`);
  setup.close();

  for (const { name, method, operation } of operations) {
    const security = operation.security ?? [];
    const schemes = security.flatMap((requirement) => Object.keys(requirement));
    const open = security.length === 0 || security.some((requirement) => Object.keys(requirement).length === 0);
    const body = method === "GET" ? undefined : (HARMLESS[name] ?? {});
    // A fresh app for each operation, so that the counts of failed attempts of one do not reach the next.
    const { call, close } = await start(state);
    try {
      if (schemes.length === 0) continue;
      // The server of this test asks for the read token, so even the reads that may be open refuse a stranger.
      assert.equal((await call(name, { body })).status, 401, `${name} without a credential`);
      if (schemes.includes("ingestToken")) continue;
      if (schemes.includes("adminToken")) {
        assert.ok(![401, 403].includes((await call(name, { auth: ADMIN, body })).status), `${name} with the administrator token`);
      } else if (schemes.includes("session") && !open) {
        assert.equal((await call(name, { auth: ADMIN, body })).status, 401, `${name} is for a session only`);
      }
      for (const role of ROLES) {
        // Signing out and ending a session is the answer itself: that one gets a session of its own.
        const auth = name === "POST /api/v1/logout" ? await signIn(call, `${role}-1`) : sessions[role];
        const reply = await call(name, { auth, body });
        assert.notEqual(reply.status, 401, `${name} as ${role}`);
        const refused = reply.status === 403 && reply.body.error === "forbidden";
        assert.equal(refused, !operation["x-nexuswave-roles"]?.includes(role), `${name} as ${role}: ${reply.status}`);
      }
    } finally {
      close();
    }
  }
});

test("a broken or too large body gets the declared answer on every operation that takes JSON", { timeout: 60_000 }, async (t) => {
  const state = await world(t);
  const setup = await start(state);
  await makeAccounts(setup.call);
  const admin = await signIn(setup.call, "admin-1");
  setup.close();
  for (const { name, operation } of operations) {
    if (operation.requestBody?.content["application/json"] === undefined) continue;
    const { call, close } = await start(state);
    try {
      const auth = operation.security?.some((requirement) => "ingestToken" in requirement) ? INGEST : admin;
      assert.equal((await call(name, { auth, raw: "{" })).status, 400, name);
      assert.equal((await call(name, { auth, raw: JSON.stringify({ filler: "x".repeat(1024 * 1024) }) })).status, 413, name);
    } finally {
      close();
    }
  }
});

test("over the request limit every operation but the liveness probe answers 429", { timeout: 60_000 }, async (t) => {
  const state = await world(t);
  const { call, close } = await start(state, new Set(), new RequestLimiter(1));
  t.after(async () => close());
  await call("GET /api/v1/info", { auth: READ });
  for (const { name, method } of operations) {
    const reply = await call(name, { auth: ADMIN, body: method === "GET" ? undefined : {} });
    if (name === "GET /healthz") assert.equal(reply.status, 200);
    else assert.deepEqual([reply.status, reply.body.error], [429, "rate_limited"], name);
  }
});

test("a server with nothing set up refuses with declared answers", { timeout: 60_000 }, async (t) => {
  const { call, close } = await start(null);
  t.after(async () => close());
  for (const { name, method } of operations) await call(name, { body: method === "GET" ? undefined : {} });
});

test("the request limit of the server starts at 300 a minute and can be changed or switched off", () => {
  assert.equal(loadConfig({}).rateLimitPerMinute, 300);
  assert.equal(loadConfig({ NEXUSWAVE_RATE_LIMIT_PER_MINUTE: "" }).rateLimitPerMinute, 300);
  assert.equal(loadConfig({ NEXUSWAVE_RATE_LIMIT_PER_MINUTE: "0" }).rateLimitPerMinute, 0);
  const standard = new RequestLimiter(loadConfig({}).rateLimitPerMinute, 60_000, () => 0);
  for (let i = 0; i < 300; i += 1) assert.equal(standard.take("a"), 0);
  assert.equal(standard.take("a"), 60_000);
});

test("the request limit counts each address by itself and forgets after its window", () => {
  assert.equal(loadConfig({ NEXUSWAVE_RATE_LIMIT_PER_MINUTE: "600" }).rateLimitPerMinute, 600);
  assert.throws(() => loadConfig({ NEXUSWAVE_RATE_LIMIT_PER_MINUTE: "-1" }));
  const off = new RequestLimiter();
  for (let i = 0; i < 10_000; i += 1) assert.equal(off.take("a"), 0);
  let now = 0;
  const limiter = new RequestLimiter(2, 1000, () => now);
  assert.deepEqual([limiter.take("a"), limiter.take("a"), limiter.take("a"), limiter.take("b")], [0, 0, 1000, 0]);
  now = 1000;
  assert.equal(limiter.take("a"), 0);
});
