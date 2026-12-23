// NEXUSWAVE-SERVER - what is being written can be waited for, so that nothing is lost or appears after a stop.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { AuditLog } from "../src/accounts/audit";
import { DataDir } from "../src/storage";

test("after flush every audit entry and data file is on disk and the folder can be removed", async () => {
  const path = await mkdtemp(join(tmpdir(), "nexuswave-pending-"));
  const data = await DataDir.open(path);
  const audit = new AuditLog(data.file("audit.jsonl"));
  const write = (status: number): void => audit.write({ actor: null, address: "", action: "x", status });
  for (let status = 0; status < 50; status += 1) write(status);
  void data.write("nodes.json", []);
  const waiting = Promise.all([audit.flush(), data.flush()]);
  // Added while waiting: still waited for.
  write(50);
  void data.write("alarms.json", []);
  await waiting;
  assert.equal((await readFile(data.file("audit.jsonl"), "utf8")).trim().split("\n").length, 51);
  assert.deepEqual((await readdir(path)).sort(), ["alarms.json", "audit.jsonl", "nodes.json"]);
  await rm(path, { recursive: true });
});

test("flush of a log that is kept in memory only ends at once", async () => {
  await new AuditLog().flush();
});
