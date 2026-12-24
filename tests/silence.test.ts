// NEXUSWAVE-SERVER - the silences the nodes report: start and end, the switch and the simulated mark, with simulated nodes.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { simulatedChain, type ChainNode } from "../src/chain";
import { SilenceLog } from "../src/emission/silence";
import type { Alarm } from "../src/monitoring/alarms";
import { DataDir } from "../src/storage";

const alarm = (node_id: string, code: string, active: boolean): Alarm => ({ node_id, code, severity: "critical", active });
const chained = (silence: boolean, simulated: boolean): ChainNode => {
  const node = structuredClone(simulatedChain(0).nodes[0]);
  if (node.meters?.input) node.meters.input.silence = silence;
  return { ...node, node_id: "mpx-1", simulated };
};

test("a silence has its start and its end, simulated nodes are marked and other alarms are left", () => {
  const log = new SilenceLog();
  log.alarm(alarm("mon-1", "sim_primary_silent", true), 500);
  log.alarm(alarm("mon-1", "sim_level_dbfs", true), 600);
  log.alarm(alarm("mon-1", "sim_silence", true), 1000);
  log.alarm(alarm("mon-1", "sim_silence", true), 2000);
  log.chain([chained(true, false)], 3000);
  log.chain([chained(false, false)], 9000);
  log.alarm(alarm("mon-1", "sim_silence", false), 11_000);
  assert.deepEqual(log.query(0, 20_000, 10), [
    { sequence: 2, node_id: "mpx-1", start_ms: 3000, end_ms: 9000, interrupted: false, simulated: false },
    { sequence: 1, node_id: "mon-1", start_ms: 1000, end_ms: 11_000, interrupted: false, simulated: true },
  ]);
  log.chain([chained(true, false)], 12_000);
  log.chain([], 13_000);
  assert.deepEqual([log.query(0, 20_000, 1)[0].end_ms, log.query(0, 20_000, 1)[0].interrupted], [13_000, true]);
});

test("on by default, switched off it records nothing, and it is kept across restarts", async (t) => {
  const path = await mkdtemp(join(tmpdir(), "nexuswave-silence-"));
  t.after(() => rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  const data = await DataDir.open(path);
  const log = new SilenceLog(data);
  assert.equal(log.enabled, true);
  log.alarm(alarm("dsp-1", "both_silent", true), 1000);
  await log.save(2000);
  const again = new SilenceLog(data);
  await again.load();
  assert.deepEqual(again.query(0, 9000, 10), [{ sequence: 1, node_id: "dsp-1", start_ms: 1000, end_ms: 2000, interrupted: true, simulated: false }]);
  await again.setEnabled(false, 3000);
  again.alarm(alarm("dsp-1", "both_silent", true), 4000);
  assert.equal(again.query(0, 9000, 10).length, 1);
  const off = new SilenceLog(data);
  await off.load();
  assert.equal(off.enabled, false);
});
