// NEXUSWAVE-SERVER - how long the history is kept, chosen while the server runs, with the limit of the disk and the memory.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { createApp } from "../src/app";
import { HISTORY_SETTINGS_FILE, HistoryControl, MAX_RETENTION_HOURS } from "../src/history/settings";
import { History } from "../src/history/store";
import { NodeRegistry } from "../src/registry";
import { DataDir } from "../src/storage";

const HOUR = 3_600_000;
const GIGABYTE = 1024 ** 3;

async function folder(t: TestContext): Promise<DataDir> {
  const path = await mkdtemp(join(tmpdir(), "nexuswave-history-"));
  t.after(() => rm(path, { recursive: true, force: true }));
  return DataDir.open(path);
}

const kept = (data: DataDir, disk: number | null = GIGABYTE) => {
  const history = new History({ file: data.file("history.jsonl") });
  return { history, control: new HistoryControl(history, data, 24, async () => disk) };
};

test("the factory keeps 24 hours and the most follows the disk, the memory or the ceiling", async (t) => {
  const data = await folder(t);
  const large = await kept(data, 1000 * GIGABYTE).control.read();
  assert.deepEqual([large.retention_hours, large.default_hours, large.kept], [24, 24, true]);
  // 16 series of a point every 10 s: a million points are 173 hours.
  assert.deepEqual([large.max_hours, large.limited_by], [173, "memory"]);
  // A small disk: half of the free space, three copies of 100 bytes a point, 5760 points an hour.
  const small = await kept(data, 100 * 1024 * 1024).control.read();
  assert.deepEqual([small.max_hours, small.limited_by, small.bytes_per_hour], [30, "disk", 576_000]);
  const roomy = new History({ maxPoints: 1_000_000_000 });
  const memory = await new HistoryControl(roomy).read();
  assert.deepEqual([memory.max_hours, memory.limited_by, memory.disk_free_bytes, memory.kept], [MAX_RETENTION_HOURS, "ceiling", null, false]);
});

test("a choice over the limit is refused, and one within it survives a restart", async (t) => {
  const data = await folder(t);
  const first = kept(data, 100 * 1024 * 1024);
  assert.equal(await first.control.change(31, 0), false);
  assert.equal(first.history.retentionHours, 24);
  assert.equal(await first.control.change(30, 0), true);
  const second = kept(data);
  await second.control.restore();
  assert.equal(second.history.retentionHours, 30);
  await data.write(HISTORY_SETTINGS_FILE, { retention_hours: -1 });
  await assert.rejects(second.control.restore(), /history-settings/);
});

test("what is already chosen stays accepted when the disk has filled", async (t) => {
  const { control, history } = kept(await folder(t), 0);
  assert.equal((await control.read()).max_hours, 0);
  assert.equal(await control.change(24, 0), true);
  assert.equal(await control.change(25, 0), false);
  assert.equal(await control.change(1, 0), true);
  assert.equal(history.retentionHours, 1);
});

test("less time drops the older readings from memory and from the file at once, and none empties both", async (t) => {
  const data = await folder(t);
  const { history, control } = kept(data);
  const now = 100 * HOUR;
  history.add("mpx-1", "mpx", "pilot_percent", 9, true, now - 5 * HOUR);
  history.add("mpx-1", "mpx", "pilot_percent", 8, true, now - 60_000);
  await history.flush(now, true);
  assert.equal((await readFile(data.file("history.jsonl"), "utf8")).trim().split("\n").length, 2);
  await control.change(2, now);
  assert.equal(history.index(now).series[0].points, 1);
  assert.equal((await readFile(data.file("history.jsonl"), "utf8")).trim().split("\n").length, 1);
  await control.change(0, now);
  assert.deepEqual(history.index(now).series, []);
  assert.equal(await readFile(data.file("history.jsonl"), "utf8"), "");
  history.add("mpx-1", "mpx", "pilot_percent", 9, true, now);
  assert.deepEqual(history.index(now).series, []);
});

test("the routes read for who may read and change only for an administrator or a technician", async (t) => {
  const admin = "a".repeat(32);
  const app = createApp(new NodeRegistry(), null, undefined, undefined, undefined, undefined, { adminToken: admin, backend: null });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/history-settings`;
  const put = (body: unknown, auth = admin) =>
    fetch(url, { method: "PUT", headers: { authorization: `Bearer ${auth}`, "content-type": "application/json", connection: "close" }, body: JSON.stringify(body) });
  assert.equal(((await (await fetch(url)).json()) as { retention_hours: number }).retention_hours, 24);
  assert.equal((await put({ retention_hours: 12 }, "b".repeat(32))).status, 401);
  for (const bad of [{}, { retention_hours: "12" }, { retention_hours: -1 }, { retention_hours: 721 }, { retention_hours: 1.5 }, { retention_hours: 1, more: 1 }, []]) {
    assert.equal((await put(bad)).status, 400, JSON.stringify(bad));
  }
  assert.equal(((await (await put({ retention_hours: 12 })).json()) as { retention_hours: number }).retention_hours, 12);
});
