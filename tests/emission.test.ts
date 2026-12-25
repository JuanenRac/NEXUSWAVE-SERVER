// NEXUSWAVE-SERVER - the emission log: periods of what was selected, with the silence switch, kept across restarts.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { createApp } from "../src/app";
import { Automation } from "../src/automation/engine";
import { INITIAL_SCHEDULE } from "../src/automation/schedule";
import { EMISSION_FILE, EmissionLog, HEARTBEAT_MS, MAX_ENTRIES } from "../src/emission/log";
import { SilenceLog } from "../src/emission/silence";
import { NodeRegistry } from "../src/registry";
import { DataDir } from "../src/storage";

async function folder(t: TestContext): Promise<DataDir> {
  const path = await mkdtemp(join(tmpdir(), "nexuswave-emission-"));
  t.after(() => rm(path, { recursive: true, force: true }));
  return DataDir.open(path);
}

/** An automation whose clock and whose level of the programme are set by the test. */
function world() {
  const state = { now: 1000, level: -14 };
  const automation = new Automation(true, (source) => (source === "program" ? state.level : -14), () => state.now);
  return { state, automation };
}

test("the silence switch is off as it comes: silence changes nothing", () => {
  assert.equal(INITIAL_SCHEDULE.silence.enabled, false);
  const { state, automation } = world();
  const log = new EmissionLog();
  log.follow(automation);
  state.level = -90;
  for (let i = 0; i < 20; i += 1) {
    state.now += 1000;
    automation.state();
  }
  assert.deepEqual(log.query(0, state.now, 10).map((entry) => entry.source), ["program"]);
});

test("switched on, silence moves to the reserve source and each period is written down", () => {
  const { state, automation } = world();
  const log = new EmissionLog();
  log.follow(automation);
  automation.save({ ...automation.current(), silence: { ...automation.current().silence, enabled: true } }, "tech");
  state.level = -90;
  for (let i = 0; i < 8; i += 1) {
    state.now += 1000;
    automation.state();
  }
  state.level = -14;
  for (let i = 0; i < 12; i += 1) {
    state.now += 1000;
    automation.state();
  }
  const [last, silent, first] = log.query(0, state.now, 10);
  assert.deepEqual([first.source, first.reason, first.source_name, first.simulated], ["program", "default", "Program", true]);
  assert.deepEqual([silent.source, silent.reason, silent.start_ms], ["reserve", "silence", first.end_ms]);
  assert.deepEqual([last.source, last.reason, last.end_ms, last.start_ms], ["program", "default", undefined, silent.end_ms]);
  automation.select({ source: "reserve", profile: "day" }, "operator-1");
  assert.deepEqual([log.query(0, state.now, 1)[0].reason, log.query(0, state.now, 1)[0].by], ["manual", "operator-1"]);
  // A range takes the periods that touch it.
  assert.deepEqual(log.query(silent.start_ms + 1, silent.start_ms + 2, 10).map((entry) => entry.reason), ["silence"]);
});

test("after a restart the period that was going on is marked as interrupted", async (t) => {
  const data = await folder(t);
  const { state, automation } = world();
  const log = new EmissionLog(data);
  await log.load();
  log.follow(automation);
  await log.save(state.now);
  state.now += HEARTBEAT_MS;
  await log.save(state.now);
  const again = new EmissionLog(data);
  await again.load();
  const [entry] = again.query(0, state.now, 10);
  assert.deepEqual([entry.interrupted, entry.end_ms], [true, state.now]);
  await data.write(EMISSION_FILE, { saved_ms: 1, entries: [{}] });
  await assert.rejects(new EmissionLog(data).load(), /emission log/);
});

test("the log has a fixed size", () => {
  const log = new EmissionLog();
  for (let i = 0; i < MAX_ENTRIES + 10; i += 1) {
    log.record({ source: `s${i}`, profile: "day", reason: "default" }, { source: "s", profile: "p" }, true, i);
  }
  const all = log.query(0, Number.MAX_SAFE_INTEGER, MAX_ENTRIES + 10);
  assert.equal(all.length, MAX_ENTRIES);
  assert.equal(all[all.length - 1].source, "s10");
});

test("the route says whether anything records, and refuses a bad range", async (t) => {
  const app = createApp(new NodeRegistry(), null);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/emission`;
  assert.deepEqual(await (await fetch(url)).json(), { available: false, simulated: false, entries: [], silences: [], warnings: [] });
  for (const query of ["?limit=0", "?limit=x", "?from_ms=2&to_ms=1", "?from_ms=-1"]) assert.equal((await fetch(url + query)).status, 400, query);
});

test("a silence a real node reports with the code of the catalogue is written down, unless the recording is off", async () => {
  const log = new SilenceLog();
  const alarm = { node_id: "mpx-1", code: "level_silence", severity: "critical" as const, active: true };
  log.alarm(alarm, 1000);
  log.alarm({ ...alarm, active: false }, 3000);
  assert.deepEqual(log.query(0, 10_000, 10).map(({ node_id, start_ms, end_ms, simulated }) => [node_id, start_ms, end_ms, simulated]), [["mpx-1", 1000, 3000, false]]);
  await log.setEnabled(false, 4000);
  log.alarm(alarm, 5000);
  assert.equal(log.query(0, 10_000, 10).length, 1);
});
