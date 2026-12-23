// NEXUSWAVE-SERVER - tests of the audio automation: the schedule and its calendar, silence fallback, override and history.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import assert from "node:assert/strict";
import { once } from "node:events";
import { readdirSync, readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { createApp } from "../src/app";
import { Automation, MAX_EVENTS, simulatedAutomation } from "../src/automation/engine";
import { activeEntry, INITIAL_SCHEDULE, localTime, parseSchedule, type Entry, type Schedule } from "../src/automation/schedule";
import { loadConfig } from "../src/config";
import { NodeRegistry } from "../src/registry";

const entry = (id: string, more: Partial<Entry>): Entry => ({ id, name: id, start: "08:00", end: "09:00", source: "reserve", profile: "day", ...more });
const withEntries = (...entries: Entry[]): Schedule => ({ ...structuredClone(INITIAL_SCHEDULE), entries });
/** 2027-01-04 is a Monday. */
const at = (text: string): number => Date.parse(`${text}Z`);

test("the initial schedule is valid and keeps the silence fallback off", () => {
  assert.notEqual(parseSchedule(structuredClone(INITIAL_SCHEDULE)), null);
  assert.equal(INITIAL_SCHEDULE.silence.enabled, false);
});

test("a schedule with unknown names, references, times or overlaps is refused", () => {
  const good = withEntries(entry("a", { days: ["mon"] }), entry("b", { days: ["mon"], start: "09:00", end: "10:00" }), entry("c", { date: "2027-01-04" }));
  assert.notEqual(parseSchedule(good), null);
  const broken: unknown[] = [
    null, [], {},
    { ...good, extra: 1 },
    { ...good, time_zone: "Mars/Olympus" },
    { ...good, sources: [] },
    { ...good, sources: [...good.sources, good.sources[0]] },
    { ...good, default: { source: "none", profile: "day" } },
    { ...good, silence: { ...good.silence, fallback_source: "none" } },
    { ...good, silence: { ...good.silence, after_ms: 1 } },
    { ...good, silence: { ...good.silence, threshold_dbfs: 3 } },
    withEntries(entry("a", { days: [] })),
    withEntries(entry("a", { days: ["mon", "mon"] })),
    withEntries(entry("a", {})),
    withEntries(entry("a", { days: ["mon"], date: "2027-01-04" })),
    withEntries(entry("a", { date: "2027-02-30" })),
    withEntries(entry("a", { days: ["mon"], end: "08:00" })),
    withEntries(entry("a", { days: ["mon"], start: "24:00" })),
    withEntries(entry("a", { days: ["mon"], source: "none" })),
    withEntries(entry("a", { days: ["mon"] }), entry("a", { days: ["tue"] })),
    withEntries(entry("a", { days: ["mon"] }), entry("b", { days: ["mon"], start: "08:59", end: "10:00" })),
    withEntries(entry("a", { days: ["sun"], start: "23:00", end: "01:00" }), entry("b", { days: ["mon"], start: "00:30", end: "02:00" })),
    withEntries(entry("a", { date: "2027-01-04", start: "23:00", end: "01:00" }), entry("b", { date: "2027-01-05", start: "00:00", end: "00:30" })),
  ];
  for (const value of broken) assert.equal(parseSchedule(value), null, JSON.stringify(value));
});

test("entries hold from their start to their end, over midnight and over the week, and a date wins", () => {
  const schedule = withEntries(
    entry("night", { days: ["sun"], start: "23:00", end: "01:00" }),
    entry("morning", { days: ["mon"] }),
    entry("special", { date: "2027-01-04", start: "08:30", end: "08:45" }),
  );
  const found = (text: string): string | null => activeEntry(schedule, localTime(at(text), "UTC"))?.id ?? null;
  assert.equal(found("2027-01-03T22:59:59"), null);
  assert.equal(found("2027-01-03T23:00:00"), "night");
  assert.equal(found("2027-01-04T00:59:59"), "night");
  assert.equal(found("2027-01-04T01:00:00"), null);
  assert.equal(found("2027-01-04T08:00:00"), "morning");
  assert.equal(found("2027-01-04T08:30:00"), "special");
  assert.equal(found("2027-01-04T08:45:00"), "morning");
  assert.equal(found("2027-01-04T09:00:00"), null);
  assert.equal(found("2027-01-11T08:30:00"), "morning");
});

test("the times are those of the time zone, also across the change of the clocks", () => {
  assert.deepEqual(localTime(at("2027-01-04T07:00:00"), "Europe/Madrid"), { date: "2027-01-04", day: "mon", minute: 480 });
  // 2027-03-28 in Madrid goes from 02:00 to 03:00.
  assert.equal(localTime(at("2027-03-28T00:59:00"), "Europe/Madrid").minute, 119);
  assert.equal(localTime(at("2027-03-28T01:00:00"), "Europe/Madrid").minute, 180);
});

test("the silence fallback waits, switches, waits again and comes back; no report changes nothing", () => {
  let now = at("2027-01-04T12:00:00");
  let level: number | null = -14;
  const automation = new Automation(true, () => level, () => now);
  const schedule = structuredClone(INITIAL_SCHEDULE);
  schedule.silence = { ...schedule.silence, enabled: true, after_ms: 5000, recover_after_ms: 2000 };
  automation.save(schedule, "t");
  const step = (ms: number, value: number | null): string => {
    now += ms;
    level = value;
    return automation.state().source;
  };
  assert.equal(step(0, -90), "program");
  assert.equal(step(4999, -90), "program");
  assert.equal(step(1, -90), "reserve");
  assert.equal(automation.state().reason, "silence");
  assert.equal(step(60_000, null), "reserve");
  assert.equal(step(1000, -14), "reserve");
  assert.equal(step(1999, -14), "reserve");
  assert.equal(step(1, -14), "program");
  const kinds = automation.events().map((event) => event.kind);
  assert.ok(kinds.indexOf("silence_fallback") >= 0 && kinds.indexOf("silence_recovered") > kinds.indexOf("silence_fallback"));
});

test("a manual override wins over schedule and silence until it is released or runs out", () => {
  let now = at("2027-01-04T07:59:00");
  const automation = new Automation(true, () => -90, () => now);
  const schedule = withEntries(entry("morning", { days: ["mon"] }));
  schedule.silence = { ...schedule.silence, enabled: true, after_ms: 100, fallback_source: "reserve" };
  automation.save(schedule, "t");
  assert.equal(automation.select({ source: "none", profile: "day" }, "ana"), false);
  assert.equal(automation.select({ source: "program", profile: "day" }, "ana", 30), true);
  now += 120_000;
  assert.deepEqual([automation.state().source, automation.state().reason, automation.state().silence_fallback], ["program", "manual", false]);
  now = at("2027-01-04T08:29:00");
  assert.deepEqual([automation.state().source, automation.state().reason, automation.state().entry_id], ["reserve", "schedule", "morning"]);
  assert.ok(automation.events().some((event) => event.kind === "override_expired"));
  automation.select({ source: "program", profile: "day" }, "ana");
  automation.release("ana");
  assert.equal(automation.state().mode, "automatic");
});

test("a saved schedule names its revision, and an override of a removed source ends", () => {
  const automation = new Automation(true, () => null, () => 0);
  automation.select({ source: "reserve", profile: "day" }, "ana");
  const next = structuredClone(INITIAL_SCHEDULE);
  next.sources = [{ id: "program", name: "Program" }];
  next.silence.fallback_source = "program";
  assert.equal((automation.save(next, "ana") as Schedule).revision, 1);
  assert.equal(automation.save(next, "ana"), "conflict");
  assert.equal(automation.state().mode, "automatic");
});

test("schedule, override and history come back, the history is bounded and damaged data is an error", () => {
  let now = 0;
  const first = new Automation(true, () => null, () => (now += 1));
  for (let i = 0; i < MAX_EVENTS; i += 1) {
    first.select({ source: "reserve", profile: "day" }, "ana");
    first.release("ana");
  }
  first.select({ source: "reserve", profile: "day" }, "ana");
  assert.equal(first.events().length, MAX_EVENTS);
  const second = new Automation(true, () => null, () => now);
  second.restore(JSON.parse(JSON.stringify(first.snapshot())));
  assert.equal(second.state().source, "reserve");
  assert.ok((second.events().at(-1)?.sequence ?? 0) > MAX_EVENTS);
  assert.throws(() => second.restore({ schedule: {}, events: [] }));
});

test("the simulation loses the program for half a minute in each cycle", () => {
  let now = 0;
  const automation = simulatedAutomation(() => now);
  const schedule = structuredClone(INITIAL_SCHEDULE);
  schedule.silence.enabled = true;
  automation.save(schedule, "t");
  const sources: string[] = [];
  for (now = 0; now < 200_000; now += 500) sources.push(automation.state().source);
  assert.equal(sources[0], "program");
  assert.ok(sources.includes("reserve"));
  assert.equal(sources.at(-1), "program");
});

test("automation is off unless asked for, and then only the state answers", async (t) => {
  assert.equal(loadConfig({}).simulateAutomation, false);
  assert.equal(loadConfig({ NEXUSWAVE_SIMULATE_AUTOMATION: "1" }).simulateAutomation, true);
  const server = createApp(new NodeRegistry(), null).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/automation`;
  assert.deepEqual(await (await fetch(base)).json(), { available: false, simulated: false });
  assert.equal((await fetch(`${base}/schedule`)).status, 404);
  assert.equal((await fetch(`${base}/history`)).status, 404);
});

test("the automation has no way to reach a node: it imports nothing that sends", () => {
  const folder = new URL("../src/automation/", import.meta.url);
  for (const name of readdirSync(folder)) {
    const text = readFileSync(new URL(name, folder), "utf8");
    assert.doesNotMatch(text, /from "(mqtt|ws|node:net|node:http)"|monitoring\/|\.publish\(/, name);
  }
});
