// NEXUSWAVE-SERVER - edge tests of the chain status check and of the feed: exact limits, values that are not numbers, bad bytes and ordering.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import assert from "node:assert/strict";
import { test } from "node:test";
import { ChainFeed, CHAIN_STALE_MS, parseChainNode, type ChainNode } from "../src/chain";
import { NodeRegistry } from "../src/registry";
import { parseEnvelope } from "../src/contracts";

const base = (): Record<string, any> => ({
  node_id: "n-1",
  level_dbfs: -12.5,
  clock_drift_ppm: 3.2,
  rtp: { received: 10, lost: 1, reordered: 0 },
  peak_limiter: { enabled: true, active: false },
  rds: { pi: "C201", ps: "NEXUS" },
  updated_ms: 1000,
});
const change = (patch: (value: Record<string, any>) => void): unknown => {
  const value = base();
  patch(value);
  return value;
};
const bytes = (value: unknown): Uint8Array => new TextEncoder().encode(typeof value === "string" ? value : JSON.stringify(value));
const node = (id: string, updatedMs: number): ChainNode => ({ ...(base() as ChainNode), node_id: id, updated_ms: updatedMs });

test("the level is accepted up to zero dBFS and refused above it, with a negative zero as zero", () => {
  assert.notEqual(parseChainNode(change((v) => { v.level_dbfs = 0; })), null);
  assert.notEqual(parseChainNode(change((v) => { v.level_dbfs = -0; })), null);
  assert.notEqual(parseChainNode(change((v) => { v.level_dbfs = -1e300; })), null);
  assert.equal(parseChainNode(change((v) => { v.level_dbfs = 1e-9; })), null);
  assert.equal(parseChainNode(change((v) => { v.level_dbfs = Number.MIN_VALUE; })), null);
  for (const bad of [Number.NaN, Infinity, -Infinity, "-1", null, true, [], {}]) {
    assert.equal(parseChainNode(change((v) => { v.level_dbfs = bad; })), null, String(bad));
  }
});

test("the clock drift is any finite number, and nothing else", () => {
  for (const good of [0, -0, 1e300, -1e300, 0.001]) assert.notEqual(parseChainNode(change((v) => { v.clock_drift_ppm = good; })), null, String(good));
  for (const bad of [Number.NaN, Infinity, -Infinity, "3", null, undefined, false]) {
    assert.equal(parseChainNode(change((v) => { v.clock_drift_ppm = bad; })), null, String(bad));
  }
});

test("the counters take whole numbers from zero to the largest safe one and nothing else", () => {
  const top = Number.MAX_SAFE_INTEGER;
  for (const key of ["received", "lost", "reordered"]) {
    assert.notEqual(parseChainNode(change((v) => { v.rtp[key] = top; })), null, `${key} top`);
    assert.notEqual(parseChainNode(change((v) => { v.rtp[key] = 0; })), null, `${key} zero`);
    for (const bad of [top + 1, -1, 0.5, Number.NaN, Infinity, "1", null, true, -0.0000001]) {
      assert.equal(parseChainNode(change((v) => { v.rtp[key] = bad; })), null, `${key} ${String(bad)}`);
    }
    assert.equal(parseChainNode(change((v) => { delete v.rtp[key]; })), null, `${key} missing`);
  }
  assert.equal(parseChainNode(change((v) => { v.updated_ms = top + 1; })), null);
  assert.equal(parseChainNode(change((v) => { v.updated_ms = -1; })), null);
  assert.equal(parseChainNode(change((v) => { v.updated_ms = 1.5; })), null);
  assert.notEqual(parseChainNode(change((v) => { v.updated_ms = 0; })), null);
});

test("the PI is four upper-case hexadecimal digits and the PS is at most eight characters", () => {
  for (const pi of ["0000", "FFFF", "C201", "09AF"]) assert.notEqual(parseChainNode(change((v) => { v.rds.pi = pi; })), null, pi);
  for (const pi of ["c201", "C20", "C2011", "G201", " C201", "C201\n", "", "０１２３", 1234, null]) {
    assert.equal(parseChainNode(change((v) => { v.rds.pi = pi; })), null, JSON.stringify(pi));
  }
  assert.notEqual(parseChainNode(change((v) => { v.rds.ps = ""; })), null);
  assert.notEqual(parseChainNode(change((v) => { v.rds.ps = "12345678"; })), null);
  assert.equal(parseChainNode(change((v) => { v.rds.ps = "123456789"; })), null);
  assert.equal(parseChainNode(change((v) => { v.rds.ps = 12; })), null);
  assert.equal(parseChainNode(change((v) => { v.rds.ps = null; })), null);
});

test("the limiter cannot be active without being enabled, and its flags are real booleans", () => {
  assert.notEqual(parseChainNode(change((v) => { v.peak_limiter = { enabled: true, active: true }; })), null);
  assert.notEqual(parseChainNode(change((v) => { v.peak_limiter = { enabled: false, active: false }; })), null);
  assert.equal(parseChainNode(change((v) => { v.peak_limiter = { enabled: false, active: true }; })), null);
  for (const bad of [0, 1, "true", null]) {
    assert.equal(parseChainNode(change((v) => { v.peak_limiter = { enabled: bad, active: false }; })), null, String(bad));
    assert.equal(parseChainNode(change((v) => { v.peak_limiter = { enabled: true, active: bad }; })), null, String(bad));
  }
});

test("a value that is not an object, or an object with a key more or less, is refused at every level", () => {
  for (const bad of [null, undefined, 1, "x", true, [], [base()]]) assert.equal(parseChainNode(bad), null, JSON.stringify(bad));
  assert.equal(parseChainNode(change((v) => { v.extra = 1; })), null);
  assert.equal(parseChainNode(change((v) => { delete v.updated_ms; })), null);
  assert.equal(parseChainNode(change((v) => { v.rtp.extra = 1; })), null);
  assert.equal(parseChainNode(change((v) => { v.rds.extra = 1; })), null);
  assert.equal(parseChainNode(change((v) => { v.peak_limiter.extra = 1; })), null);
  for (const key of ["rtp", "peak_limiter", "rds"]) {
    for (const bad of [null, [], "x", 1]) assert.equal(parseChainNode(change((v) => { v[key] = bad; })), null, `${key} ${JSON.stringify(bad)}`);
  }
  // A key with the right count but the wrong name does not pass for a missing one.
  assert.equal(parseChainNode(change((v) => { v.rtp = { received: 1, lost: 1, other: 1 }; })), null);
});

test("the node id is 1 to 63 lower-case letters, digits and inner hyphens, and the first character is not a hyphen", () => {
  const ok = (id: unknown) => parseChainNode(change((v) => { v.node_id = id; })) !== null;
  assert.equal(ok("a"), true);
  assert.equal(ok("0"), true);
  assert.equal(ok("a".repeat(63)), true);
  assert.equal(ok("a".repeat(64)), false);
  assert.equal(ok("a-"), true, "a trailing hyphen is allowed by the pattern of the contract");
  for (const bad of ["", "-a", "A", "a_b", "a b", "a.b", "a/b", "a\n", "é", 5, null]) assert.equal(ok(bad), false, JSON.stringify(bad));
});

test("the feed takes a topic only for a whole lower-case node id between the two fixed segments", () => {
  const feed = new ChainFeed();
  const ok = ["nexuswave/a/chain", `nexuswave/${"a".repeat(63)}/chain`, "nexuswave/0-9/chain"];
  const bad = [
    `nexuswave/${"a".repeat(64)}/chain`, "nexuswave//chain", "nexuswave/A/chain", "nexuswave/a/chain/", "/nexuswave/a/chain", "nexuswave/a/b/chain",
    "nexuswave/a/chain\n", "nexuswave/-a/chain", "NEXUSWAVE/a/chain", "nexuswave/+/chain", "nexuswave/#", "nexuswave/a/Chain", "",
  ];
  for (const topic of ok) assert.equal(feed.accepts(topic), true, topic);
  for (const topic of bad) {
    assert.equal(feed.accepts(topic), false, JSON.stringify(topic));
    assert.equal(feed.handle(topic, bytes(node("a", 1))), false, JSON.stringify(topic));
  }
  assert.deepEqual(feed.source(1).nodes, []);
});

test("a payload of exactly 4096 bytes is read and one byte more is dropped before it is parsed", () => {
  const feed = new ChainFeed();
  const padded = (size: number): Uint8Array => {
    const text = JSON.stringify(node("a", 1));
    return bytes(text + " ".repeat(size - text.length));
  };
  assert.equal(padded(4096).length, 4096);
  assert.equal(feed.handle("nexuswave/a/chain", padded(4097)), false);
  assert.equal(feed.handle("nexuswave/a/chain", padded(4096)), true);
  // The limit counts bytes, not characters: a text of fewer characters can still be too long.
  const wide = JSON.stringify({ ...node("b", 1), pad: "é".repeat(2100) });
  assert.ok(wide.length < 4096 && bytes(wide).length > 4096);
  assert.equal(feed.handle("nexuswave/b/chain", bytes(wide)), false);
});

test("bytes that are not a JSON object of the contract are dropped without an error and change nothing", () => {
  const feed = new ChainFeed();
  assert.equal(feed.handle("nexuswave/a/chain", bytes(node("a", 5))), true);
  const hostile: Uint8Array[] = [
    bytes("null"), bytes("[]"), bytes("0"), bytes('"x"'), bytes("{"), bytes(""), bytes(" "), bytes("{}"), bytes('{"node_id":"a"}'),
    Uint8Array.of(0xff, 0xfe, 0x00), Uint8Array.of(0xef, 0xbb, 0xbf, ...bytes(node("a", 9))), bytes(JSON.stringify(node("a", 9)) + "x"),
    bytes(JSON.stringify(node("a", 9)).replace('"updated_ms":9', '"updated_ms":1e999')),
  ];
  for (const payload of hostile) {
    if (payload.length === 0) continue;
    assert.equal(feed.handle("nexuswave/a/chain", payload), false, Buffer.from(payload).toString("hex"));
  }
  assert.equal(feed.source(5).nodes[0]?.updated_ms, 5);
});

test("a status with the id of another node is not taken, whichever way the ids differ", () => {
  const feed = new ChainFeed();
  assert.equal(feed.handle("nexuswave/a/chain", bytes(node("b", 1))), false);
  assert.equal(feed.handle("nexuswave/a/chain", bytes(node("a-", 1))), false);
  assert.equal(feed.handle("nexuswave/a/chain", bytes(node("a", 1))), true);
  assert.deepEqual(feed.source(1).nodes.map((item) => item.node_id), ["a"]);
});

test("a status of the same moment replaces the last one and only an older one is refused", () => {
  const feed = new ChainFeed();
  const first = { ...node("a", 100), level_dbfs: -10 };
  const same = { ...node("a", 100), level_dbfs: -20 };
  assert.equal(feed.handle("nexuswave/a/chain", bytes(first)), true);
  assert.equal(feed.handle("nexuswave/a/chain", bytes(same)), true, "the same moment is not older");
  assert.equal(feed.source(100).nodes[0]?.level_dbfs, -20);
  assert.equal(feed.handle("nexuswave/a/chain", bytes(node("a", 99))), false);
  assert.equal(feed.source(100).nodes[0]?.level_dbfs, -20);
});

test("an empty payload removes a node once, and for a node never seen it changes nothing", () => {
  const feed = new ChainFeed();
  assert.equal(feed.handle("nexuswave/a/chain", new Uint8Array(0)), false);
  feed.handle("nexuswave/a/chain", bytes(node("a", 1)));
  assert.equal(feed.handle("nexuswave/a/chain", new Uint8Array(0)), true);
  assert.equal(feed.handle("nexuswave/a/chain", new Uint8Array(0)), false);
  assert.deepEqual(feed.source(1).nodes, []);
  // After a removal an older status is taken again: the node is new to the feed.
  assert.equal(feed.handle("nexuswave/a/chain", bytes(node("a", 0))), true);
});

test("a node is in the answer up to exactly the stale time and out one millisecond later", () => {
  const feed = new ChainFeed(1000);
  feed.handle("nexuswave/a/chain", bytes(node("a", 5000)));
  assert.equal(feed.source(5999).nodes.length, 1);
  assert.equal(feed.source(6000).nodes.length, 1);
  assert.equal(feed.source(6001).nodes.length, 0);
  assert.equal(feed.source(5000).nodes.length, 1);
  assert.equal(feed.source(0).nodes.length, 1, "a status from the future is not stale");
  const standard = new ChainFeed();
  standard.handle("nexuswave/a/chain", bytes(node("a", 0)));
  assert.equal(standard.source(CHAIN_STALE_MS).nodes.length, 1);
  assert.equal(standard.source(CHAIN_STALE_MS + 1).nodes.length, 0);
  const zero = new ChainFeed(0);
  zero.handle("nexuswave/a/chain", bytes(node("a", 7)));
  assert.equal(zero.source(7).nodes.length, 1);
  assert.equal(zero.source(8).nodes.length, 0);
});

test("the nodes come sorted by id as plain text, whatever the order they arrived in, and never as simulated", () => {
  const feed = new ChainFeed();
  for (const id of ["b", "a-1", "a", "10", "9", "a1", "0"]) feed.handle(`nexuswave/${id}/chain`, bytes(node(id, 1)));
  const answer = feed.source(1);
  assert.equal(answer.simulated, false);
  assert.deepEqual(answer.nodes.map((item) => item.node_id), ["0", "10", "9", "a", "a-1", "a1", "b"]);
  // The answer is a copy of the list: changing it does not change the feed.
  answer.nodes.pop();
  assert.equal(feed.source(1).nodes.length, 7);
});

test("the registry keeps a node online exactly up to its limit and a known node at the limit is still updated", () => {
  const registry = new NodeRegistry(100, 2);
  const message = (source: string, type = "state.heartbeat") =>
    parseEnvelope({ schema_version: "0.0.1", msg_type: type, msg_id: "m", timestamp_ms: 1, source, payload: {} });
  const a = message("a");
  const b = message("b");
  const c = message("c");
  assert.ok(a && b && c);
  assert.equal(registry.record(a, 0), true);
  assert.equal(registry.record(b, 50), true);
  assert.equal(registry.record(c, 60), false);
  assert.equal(registry.record(a, 100), true, "a known node at the limit is updated");
  const listed = registry.list(150);
  assert.deepEqual(listed.map((item) => [item.node_id, item.online]), [["a", true], ["b", true]]);
  assert.equal(registry.list(151).find((item) => item.node_id === "b")?.online, false);
  assert.equal(registry.list(150).find((item) => item.node_id === "b")?.online, true);
  assert.equal(registry.list(1e12).every((item) => !item.online), true);
  const again = message("a", "node.alarm.event");
  assert.ok(again);
  registry.record(again, 120);
  assert.equal(registry.list(120).find((item) => item.node_id === "a")?.last_message, "node.alarm.event");
  assert.equal(registry.list(120).length, 2, "the order of the first arrival is kept");
});
