// NEXUSWAVE-SERVER - the power timetable: slots, limits, ramp, an unset clock and the routes.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { PowerSchedules } from "../src/power/routes";
import { advance, emptyPower, nextPower, noLevel, parsePower, powerAt, type PowerProgramme } from "../src/power/schedule";
import { DataDir } from "../src/storage";

const slot = (from: string, to: string, power_w: number, more: object = {}) => ({ enabled: true, days: [], from, to, priority: 1, power_w, ...more });
const programme = (more: Partial<PowerProgramme> = {}): PowerProgramme =>
  ({ ...emptyPower(), enabled: true, max_w: 100, default_w: 10, slots: [slot("08:00", "20:00", 80), slot("20:00", "08:00", 40)], ...more });
const at = (day: number, hour: number) => new Date(2026, 11, day, hour, 0);

test("two slots a day, weekdays, a dated exception and a choice by hand, never over the maximum", () => {
  assert.equal(powerAt(programme(), at(24, 9)).power_w, 80);
  assert.equal(powerAt(programme(), at(24, 23)).power_w, 40);
  const more = programme({ slots: [slot("00:00", "00:00", 50, { days: [4] }), slot("00:00", "00:00", 90, { date_from: "2026-12-24", date_to: "2026-12-24" })] });
  assert.deepEqual([powerAt(more, at(24, 1)).power_w, powerAt(more, at(31, 1)).power_w, powerAt(more, at(25, 1))], [90, 50, { power_w: 10, reason: "default" }]);
  const by = programme({ override: { power_w: 100, until_ms: at(24, 10).getTime() }, max_w: 60 });
  assert.deepEqual(powerAt(by, at(24, 9)), { power_w: 60, reason: "override" });
  assert.equal(powerAt(by, at(24, 11)).power_w, 60);
  assert.deepEqual(nextPower(programme(), at(24, 9)), { at_ms: at(24, 20).getTime(), power_w: 40 });
  for (const bad of [programme({ default_w: 101 }), programme({ slots: [slot("08:00", "20:00", 101)] }), programme({ ramp_s: 601 }), programme({ override: { power_w: 200, until_ms: 1 } })]) {
    assert.equal(parsePower(bad), null);
  }
  assert.ok(parsePower(programme()));
});

test("a ramp goes step by step, an unset clock keeps the level and a lower maximum acts at once", () => {
  const ramped = programme({ ramp_s: 100 });
  const start = at(24, 19).getTime() + 3_500_000;
  let level = advance(ramped, noLevel(), start);
  assert.equal(level.level_w, 80);
  level = advance(ramped, level, at(24, 20).getTime());
  assert.equal(level.level_w, 80);
  level = advance(ramped, level, at(24, 20).getTime() + 50_000);
  assert.equal(level.level_w, 60);
  assert.equal(advance(ramped, level, 1000).level_w, 60);
  assert.equal(advance({ ...ramped, max_w: 20, slots: [], default_w: 10 }, level, at(24, 20).getTime() + 60_000).level_w, 20);
});

test("off until turned on, kept in the data folder and the changes written down", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "nexuswave-power-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const data = await DataDir.open(folder);
  const power = new PowerSchedules(data);
  assert.equal(power.status("tx-1", at(24, 9).getTime()).programme.enabled, false);
  await power.set("tx-1", programme(), at(24, 9).getTime());
  power.tick(at(24, 21).getTime());
  const status = power.status("tx-1", at(24, 21).getTime());
  assert.deepEqual([status.level_w, status.reason, status.simulated], [40, "slot", true]);
  assert.deepEqual(status.changes.map((change) => change.power_w), [40, 80]);
  await data.flush();
  const again = new PowerSchedules(await DataDir.open(folder));
  await again.load();
  assert.equal(again.status("tx-1", at(24, 9).getTime()).programme.max_w, 100);
});
