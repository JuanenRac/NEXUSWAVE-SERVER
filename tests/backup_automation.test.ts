// NEXUSWAVE-SERVER - the audio automation in the encrypted backup: what is carried, what a restore changes and what it refuses.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { AUTOMATION_FILE, automationBackup, parseSaved } from "../src/automation/backup";
import { Automation, simulatedAutomation } from "../src/automation/engine";
import { DataDir } from "../src/storage";

async function folder(t: TestContext): Promise<DataDir> {
  const path = await mkdtemp(join(tmpdir(), "nexuswave-backup-"));
  t.after(() => rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  return DataDir.open(path);
}

function used(): Automation {
  const engine = simulatedAutomation(() => 1_000_000);
  assert.ok(engine.select({ source: "reserve", profile: "day" }, "ana", 30));
  return engine;
}

test("a backup carries the automation of a running engine and a restore puts it back and writes it", async (t) => {
  const saved = await automationBackup(used(), await folder(t)).read();
  assert.ok(saved !== null);
  assert.deepEqual(parseSaved(JSON.parse(JSON.stringify(saved))), saved);
  const target = await folder(t);
  const engine = new Automation(true, () => null, () => 2_000_000);
  for (let index = 0; index < 20; index++) engine.select({ source: "program", profile: "day" }, "eva");
  const before = engine.events().at(-1)?.sequence ?? 0;
  const version = engine.version;
  await automationBackup(engine, target).write(saved);
  assert.equal(engine.state().source, "reserve");
  assert.equal(engine.state().mode, "manual");
  assert.ok(engine.version > version);
  // A client that asks for what comes after the last number it saw still gets the new events.
  assert.ok((engine.events().at(-1)?.sequence ?? 0) > before);
  const written = JSON.parse(await readFile(target.file(AUTOMATION_FILE), "utf8")) as { override: { by: string } };
  assert.equal(written.override.by, "ana");
});

test("with automation off the kept file goes in the backup and comes back", async (t) => {
  const source = await folder(t);
  assert.equal(await automationBackup(null, source).read(), null);
  await source.write(AUTOMATION_FILE, used().snapshot());
  const saved = await automationBackup(null, source).read();
  assert.equal(saved?.override?.source, "reserve");
  const target = await folder(t);
  await automationBackup(null, target).write(saved as NonNullable<typeof saved>);
  assert.deepEqual(await target.read(AUTOMATION_FILE), saved);
});

test("automation data that does not follow the rules is refused whole", () => {
  const good = used().snapshot();
  assert.ok(parseSaved(good) !== null);
  for (const bad of [
    null,
    [],
    { ...good, schedule: {} },
    { ...good, events: "none" },
    { ...good, events: [{ sequence: "1" }] },
    { ...good, events: [{ ...good.events[0], extra: true }] },
    { ...good, override: undefined },
    { ...good, override: { ...good.override, source: "nowhere" } },
  ]) {
    assert.equal(parseSaved(bad), null, JSON.stringify(bad));
  }
});
