// NEXUSWAVE-SERVER - history of readings: steps, retention, the file and the routes. Made-up readings, a temporary folder.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import assert from "node:assert/strict";
import { once } from "node:events";
import { appendFile, mkdtemp, readFile, rm } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createApp } from "../src/app";
import { simulatedChain } from "../src/chain";
import { loadConfig } from "../src/config";
import type { Envelope } from "../src/contracts";
import { History, MAX_SERIES } from "../src/history/store";
import { NodeRegistry } from "../src/registry";

const HOUR = 3_600_000;
const T = 1_800_000_000_000;

const telemetry = (source: string, payload: Record<string, unknown>, msg_type: Envelope["msg_type"] = "audio.mpx.status"): Envelope => ({
  schema_version: "0.0.1", msg_type, msg_id: "1", timestamp_ms: 5, source, payload,
});

const points = (history: History, node = "mpx-1", from = T - HOUR, to = T + HOUR, max = 2000) =>
  history.query(node, from, to, max, to)?.series[0].points ?? [];

async function temporary(t: { after: (work: () => Promise<void>) => void }): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), "nexuswave-history-"));
  t.after(async () => rm(folder, { recursive: true, force: true }));
  return join(folder, "history.jsonl");
}

test("a step keeps the lowest, the mean and the highest reading, and the simulated mark", () => {
  const history = new History({ stepS: 10 });
  for (const [at, value] of [[0, 4], [1000, 10], [9999, 7]]) history.add("mpx-1", "mpx", "pilot_percent", value, at === 1000, T + at);
  history.add("mpx-1", "mpx", "pilot_percent", 9, false, T + 10_000);
  assert.deepEqual(points(history), [
    { t_ms: T, min: 4, mean: 7, max: 10, count: 3, simulated: true },
    { t_ms: T + 10_000, min: 9, mean: 9, max: 9, count: 1, simulated: false },
  ]);
});

test("a long range is grouped so that no series has more points than asked", () => {
  const history = new History({ stepS: 10 });
  for (let i = 0; i < 360; i += 1) history.add("mpx-1", "mpx", "deviation_khz", i, false, T + i * 10_000);
  const found = history.query("mpx-1", T + 5000, T + HOUR, 30, T + HOUR);
  assert.ok(found !== null && found.series[0].points.length <= 30);
  assert.equal(found.step_ms % 10_000, 0);
  assert.equal(found.series[0].points.reduce((sum, point) => sum + point.count, 0), 360);
});

test("readings older than the retention go, and 0 hours keeps nothing", () => {
  const history = new History({ retentionHours: 1, stepS: 10 });
  history.add("mpx-1", "mpx", "temperature", 40, false, T);
  history.add("mpx-1", "mpx", "temperature", 41, false, T + 2 * HOUR);
  assert.deepEqual(points(history, "mpx-1", T, T + 3 * HOUR).map((point) => point.max), [41]);
  assert.deepEqual(history.index(T + 4 * HOUR).series, []);
  assert.equal(history.query("mpx-1", 0, T + 4 * HOUR, 100, T + 4 * HOUR), null);
  const off = new History({ retentionHours: 0 });
  off.add("mpx-1", "mpx", "temperature", 40, false, T);
  assert.deepEqual(off.index(T).series, []);
});

test("only a telemetry message of its own node with numbers is taken", () => {
  const history = new History();
  history.addMessage(telemetry("mpx-1", { node_id: "other", metrics: { a: 1 } }), T);
  history.addMessage(telemetry("mpx-1", { node_id: "mpx-1", metrics: [1] }), T);
  history.addMessage(telemetry("mpx-1", { node_id: "mpx-1", metrics: { a: 1 } }, "state.heartbeat"), T);
  history.addMessage(telemetry("mpx-1", { node_id: "mpx-1", metrics: { "Bad Name": 1, text: "1", huge: 1e300, nothing: null } }), T);
  assert.deepEqual(history.index(T).series, []);
  history.addMessage(telemetry("mpx-1", { node_id: "mpx-1", metrics: { level_dbfs: -12 }, simulated: true }, "audio.source.status"), T);
  assert.deepEqual(history.index(T).series.map((item) => [item.kind, item.metric, item.simulated]), [["source", "level_dbfs", true]]);
});

test("the chain status of a node is kept, marked when it is simulated", () => {
  const history = new History();
  const status = simulatedChain(T);
  for (const node of status.nodes) history.addChain(node, status.simulated, T);
  const series = history.index(T).series;
  assert.equal(series.length, 12);
  assert.ok(series.every((item) => item.kind === "chain" && item.simulated));
});

test("the number of series and of points is bounded", () => {
  const history = new History({ maxPoints: 1000, stepS: 1 });
  for (let i = 0; i < MAX_SERIES + 10; i += 1) history.add("mpx-1", "mpx", `m${i}`, 1, false, T);
  assert.equal(history.index(T).series.length, MAX_SERIES);
  for (let i = 1; i <= 1000; i += 1) history.add("mpx-1", "mpx", "m0", i, false, T + i * 1000);
  const total = history.index(T + 1000_000).series.reduce((sum, item) => sum + item.points, 0);
  assert.ok(total <= 1000);
});

test("the file brings the history back, without the line a power cut broke", async (t) => {
  const file = await temporary(t);
  const first = new History({ file, stepS: 10 });
  first.add("mpx-1", "mpx", "pilot_percent", 9, true, T);
  first.add("mpx-1", "mpx", "pilot_percent", 8, false, T + 10_000);
  await first.flush(T + 15_000);
  assert.equal((await readFile(file, "utf8")).split("\n").filter(Boolean).length, 1, "an open step waits");
  await first.flush(T + 15_000, true);
  await appendFile(file, '["mpx-1","mpx","pil');
  const second = new History({ file, stepS: 10 });
  await second.load(T + 20_000);
  assert.deepEqual(points(second).map((point) => [point.mean, point.simulated]), [[9, true], [8, false]]);
  // The same step goes on after a restart and the later line replaces the earlier.
  second.add("mpx-1", "mpx", "pilot_percent", 10, false, T + 12_000);
  await second.flush(T + HOUR);
  const third = new History({ file, stepS: 10 });
  await third.load(T + HOUR);
  assert.deepEqual(points(third).map((point) => [point.mean, point.count]), [[9, 1], [9, 2]]);
});

test("a file that is mostly out of date is written again", async (t) => {
  const file = await temporary(t);
  const history = new History({ file, retentionHours: 1, stepS: 1 });
  for (let i = 0; i < 1500; i += 1) history.add("mpx-1", "mpx", "a", i, false, T + i * 1000);
  await history.flush(T + 1500_000);
  history.add("mpx-1", "mpx", "a", 1, false, T + 3 * HOUR);
  await history.flush(T + 3 * HOUR + 2000);
  assert.equal((await readFile(file, "utf8")).split("\n").filter(Boolean).length, 1);
});

test("the settings of the history have their defaults and bounds", () => {
  const config = loadConfig({});
  assert.deepEqual([config.historyHours, config.historyStepS, config.historyMaxPoints], [24, 10, 1_000_000]);
  assert.equal(loadConfig({ NEXUSWAVE_HISTORY_HOURS: "0" }).historyHours, 0);
  assert.throws(() => loadConfig({ NEXUSWAVE_HISTORY_HOURS: "721" }));
  assert.throws(() => loadConfig({ NEXUSWAVE_HISTORY_STEP_S: "0" }));
});

test("the telemetry posted to the server is read back from the routes", async (t) => {
  const app = createApp(new NodeRegistry(), "i".repeat(32));
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    server.closeAllConnections();
    server.close();
  });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const body = JSON.stringify(telemetry("mpx-1", { node_id: "mpx-1", metrics: { pilot_percent: 9 }, simulated: true }));
  const headers = { authorization: `Bearer ${"i".repeat(32)}`, "content-type": "application/json", connection: "close" };
  assert.equal((await fetch(`${base}/api/v1/messages`, { method: "POST", headers, body })).status, 202);
  const index = (await (await fetch(`${base}/api/v1/history`)).json()) as { series: unknown[] };
  assert.equal(index.series.length, 1);
  const found = (await (await fetch(`${base}/api/v1/history/mpx-1`)).json()) as { series: { points: { mean: number; simulated: boolean }[] }[] };
  assert.deepEqual([found.series[0].points[0].mean, found.series[0].points[0].simulated], [9, true]);
  for (const query of ["from_ms=5&to_ms=5", "max_points=3000", "from_ms=x"]) {
    assert.equal((await fetch(`${base}/api/v1/history/mpx-1?${query}`)).status, 400, query);
  }
  assert.equal((await fetch(`${base}/api/v1/history/nobody`)).status, 404);
});
