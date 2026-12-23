// NEXUSWAVE-SERVER - random and damaged input from a fixed seed, to the parsers and to every route. NEXUSWAVE_TEST_SEED
// repeats a run with another one. Loopback only.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { AuditLog } from "../src/accounts/audit";
import { recoveryCode } from "../src/accounts/recovery";
import { Sessions } from "../src/accounts/sessions";
import { parseBackupUsers, Users } from "../src/accounts/users";
import { createApp } from "../src/app";
import { ChainFeed, parseChainNode } from "../src/chain";
import { parseEnvelope, readEnvelope } from "../src/contracts";
import { FailureLimiter } from "../src/limiter";
import { parseSignature, readPackage, Rejected } from "../src/maintenance/package";
import { AlarmStore, parseAlarm } from "../src/monitoring/alarms";
import { redundancyConfig } from "../src/redundancy/controller";
import { simulatedRedundancy } from "../src/redundancy/source";
import { NodeRegistry, parseNodes } from "../src/registry";
import { DataDir } from "../src/storage";
import { studioFile } from "../src/web/server";

const SEED = Number(process.env.NEXUSWAVE_TEST_SEED ?? 20_190);

/** mulberry32: the same numbers for the same seed. */
function random(seed: number) {
  let state = seed >>> 0;
  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
  const below = (limit: number): number => Math.floor(next() * limit);
  const pick = <T>(items: readonly T[]): T => items[below(items.length)];
  const WORDS = [
    "", " ", "a", "mpx-1", "node.alarm.event", "node.command.result", "state.heartbeat", "0.0.1", "critical", "admin", "main", "restart",
    "identify", "confirm", "../..", "%2e%2e", "__proto__", "constructor", "\u0000", "ñ€", "x".repeat(300), "C201", "1.2.3", "ack",
  ];
  const KEYS = [
    "schema_version", "msg_type", "msg_id", "timestamp_ms", "source", "payload", "code", "severity", "active", "node_id", "name", "password",
    "role", "confirm", "leg", "arguments", "timeout_ms", "passphrase", "backup", "users", "nodes", "rtp", "rds", "__proto__", "toString",
  ];
  const value = (depth = 0): unknown => {
    switch (below(depth > 2 ? 5 : 7)) {
      case 0: return null;
      case 1: return next() < 0.5;
      case 2: return pick([0, 1, -1, 1.5, 2 ** 53, 1000, 30_000, 1e308]);
      case 3:
      case 4: return pick(WORDS);
      case 5: return Array.from({ length: below(4) }, () => value(depth + 1));
      default: return Object.fromEntries(Array.from({ length: below(8) }, () => [pick(KEYS), value(depth + 1)]));
    }
  };
  const bytes = (limit: number): Buffer => Buffer.from(Array.from({ length: below(limit) }, () => below(256)));
  return { next, below, pick, value, bytes, word: () => pick(WORDS) };
}

/** A valid message with some of its fields changed. */
const damaged = (r: ReturnType<typeof random>, whole: Record<string, unknown>): Record<string, unknown> => {
  const copy = { ...whole };
  for (let index = r.below(3); index >= 0; index -= 1) copy[r.pick([...Object.keys(whole), "extra"])] = r.value();
  return copy;
};

test(`parsers take any input without an error (seed ${SEED})`, async () => {
  const r = random(SEED);
  const feed = new ChainFeed();
  const alarms = new AlarmStore();
  const message = { schema_version: "0.0.1", msg_type: "node.alarm.event", msg_id: "1", timestamp_ms: 1, source: "mpx-1", payload: {} };
  const alarm = { code: "low_level", severity: "critical", active: true };
  const chain = {
    node_id: "mpx-1", level_dbfs: -9, clock_drift_ppm: 0, rtp: { received: 1, lost: 0, reordered: 0 },
    peak_limiter: { enabled: false, active: false }, rds: { pi: "C201", ps: "" }, updated_ms: 1,
  };
  for (let index = 0; index < 4000; index += 1) {
    const any = r.value();
    const envelope = parseEnvelope(r.next() < 0.3 ? any : damaged(r, { ...message, payload: damaged(r, alarm) }));
    if (envelope !== null) parseAlarm(envelope);
    readEnvelope(r.bytes(200));
    parseChainNode(damaged(r, chain));
    feed.handle("nexuswave/mpx-1/chain", r.next() < 0.5 ? r.bytes(80) : Buffer.from(JSON.stringify(damaged(r, chain))), 10_000);
    parseNodes(any);
    parseBackupUsers(Array.isArray(any) ? any : [any]);
    alarms.restore({ active: [any], history: [any] });
    alarms.restore(any);
    recoveryCode(r.word() + r.word());
    for (const node of feed.source(10_000).nodes) assert.ok(node.level_dbfs <= 0);
    try {
      redundancyConfig(any);
    } catch (error) {
      assert.ok(error instanceof Error && !(error instanceof TypeError), String(error));
    }
    try {
      parseSignature(JSON.stringify(any) ?? "");
    } catch (error) {
      assert.ok(error instanceof Rejected, String(error));
    }
  }
});

test(`a damaged package is refused, never read past its end (seed ${SEED})`, () => {
  const r = random(SEED + 1);
  const header = Buffer.alloc(512);
  header.write("dist/server.mjs", 0);
  header.write("00000000004\0", 124);
  header.write("0", 156);
  const tar = Buffer.concat([header, Buffer.from("abcd".padEnd(512, "\0")), Buffer.alloc(1024)]);
  assert.equal(readPackage(gzipSync(tar)).length, 1);
  for (let index = 0; index < 600; index += 1) {
    const copy = Buffer.from(tar);
    for (let change = r.below(12); change >= 0; change -= 1) copy[r.below(512)] = r.below(256);
    const archive = r.next() < 0.1 ? r.bytes(100) : gzipSync(r.next() < 0.2 ? copy.subarray(0, r.below(copy.length)) : copy);
    try {
      for (const entry of readPackage(archive)) {
        assert.ok(!entry.name.split("/").includes(".."), entry.name);
        assert.ok(entry.data.length <= tar.length);
      }
    } catch (error) {
      assert.ok(error instanceof Rejected, String(error));
    }
  }
});

test(`no path of the web front leaves its folder (seed ${SEED})`, async () => {
  const r = random(SEED + 2);
  const root = resolve("tests");
  const pieces = ["/", "..", "%2e%2e", "%2f", "%5c", "\\", ".", "%00", "%", "C:", "fuzz.test.ts", "package.json", "a", "%c3%b1", "//"];
  for (let index = 0; index < 500; index += 1) {
    const path = `/${Array.from({ length: r.below(8) }, () => r.pick(pieces)).join(r.pick(["/", ""]))}`;
    const file = await studioFile(root, path);
    assert.ok(file === null || file.startsWith(root + sep), `${path} -> ${file}`);
  }
});

test(`no route fails or lets in a request without credentials (seed ${SEED})`, async (t) => {
  const r = random(SEED + 3);
  const folder = await mkdtemp(join(tmpdir(), "nexuswave-random-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const data = await DataDir.open(folder);
  const users = await Users.open(data);
  await users.add("admin", "correct horse battery", "admin");
  const sessions = new Sessions();
  const accounts = { users, sessions, audit: new AuditLog() };
  const admin = "a".repeat(32);
  const ingest = "i".repeat(32);
  const open = new FailureLimiter(0);
  const server = createApp(new NodeRegistry(), ingest, undefined, undefined, open, undefined, { adminToken: admin, backend: null, limiter: open },
    accounts, undefined, undefined, undefined, undefined, simulatedRedundancy()).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const contract = JSON.parse(await readFile(fileURLToPath(new URL("../docs/contract/nexuswave-server.openapi.json", import.meta.url)), "utf8")) as {
    paths: Record<string, Record<string, { security?: Record<string, unknown>[] }>>;
  };
  const operations = Object.entries(contract.paths).flatMap(([path, item]) =>
    Object.entries(item).map(([method, operation]) => ({ path, method: method.toUpperCase(), locked: (operation.security ?? []).length > 0 && !(operation.security ?? []).some((need) => Object.keys(need).length === 0) })));
  const token = sessions.create("admin");
  for (let index = 0; index < 900; index += 1) {
    const operation = r.pick(operations);
    const path = operation.path.replace(/\{[a-z_]+\}/g, () => encodeURIComponent(r.pick(["mpx-1", "program-sim", "admin", "..", "x y", "ñ", "a".repeat(100)])));
    const who = r.pick(["none", "none", "wrong", "session", "admin", "ingest"]);
    const authorization = { none: null, wrong: `Bearer ${r.pick(["", "x", "a".repeat(31)])}`, session: `Bearer ${token}`, admin: `Bearer ${admin}`, ingest: `Bearer ${ingest}` }[who];
    const headers: Record<string, string> = { "content-type": r.pick(["application/json", "application/json", "text/plain", "application/json; charset=nothing"]) };
    if (authorization !== null && authorization !== undefined) headers.authorization = authorization;
    const body = r.next() < 0.2 ? r.pick(["{", "[", "\"x\"", "null", "{\"a\":".repeat(500)]) : JSON.stringify(r.value()) ?? "";
    const query = r.next() < 0.3 ? `?limit=${encodeURIComponent(r.word())}&after=${encodeURIComponent(r.word())}&component=${r.pick(["server", "x&component=studio"])}` : "";
    const reply = await fetch(`${base}${path}${query}`, { method: operation.method, headers, ...(operation.method === "GET" ? {} : { body }) });
    await reply.arrayBuffer();
    const where = `${operation.method} ${path} ${who} ${body.slice(0, 80)} -> ${reply.status}`;
    assert.ok(reply.status < 500 || reply.status === 503, where);
    if (operation.locked && (who === "none" || who === "wrong")) assert.ok(reply.status >= 400, where);
  }
});
