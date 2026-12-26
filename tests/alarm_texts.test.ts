// NEXUSWAVE-SERVER - the words of the alarms of the nodes, their language and the simulated mark.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createApp } from "../src/app";
import type { Envelope } from "../src/contracts";
import { AlarmStore } from "../src/monitoring/alarms";
import { CommandCenter } from "../src/monitoring/commands";
import { AlarmSettingsStore } from "../src/monitoring/settings";
import { SimulatedNodes } from "../src/monitoring/simulated";
import { CODE_TEXTS, LANGUAGES, splitSimulated, translateMessage } from "../src/monitoring/texts";
import { NodeRegistry } from "../src/registry";
import { DataDir } from "../src/storage";

const NODE_CODES = ["rds_emergency_warning", "audio_stream_lost", "audio_path_a_down", "audio_path_b_down"];
/** The sentences the nodes of the repositories NEXUSWAVE-NODE-RDS and NEXUSWAVE-NODE-IP-MPX write. */
const NODE_SENTENCES = [
  "Emergency warning in the RDS settings of the node; the subcarrier is not generated",
  "Test of the emergency warning in the RDS settings of the node; the subcarrier is not generated",
  "the network audio stopped arriving",
  "no packets on network path A",
  "no packets on network path B",
  "no packets on path A and B",
];

test("the four alarms of the nodes and their sentences are said in the eight languages", () => {
  for (const code of NODE_CODES) {
    for (const language of LANGUAGES) assert.ok(CODE_TEXTS[code][language].title !== "" && CODE_TEXTS[code][language].action !== "", `${code} ${language}`);
  }
  for (const sentence of NODE_SENTENCES) {
    const said = new Set(LANGUAGES.map((language) => translateMessage(sentence, language)));
    assert.equal(said.size, LANGUAGES.length, sentence);
  }
  assert.equal(translateMessage("Simulated: the network audio stopped arriving", "es"), "el audio de red ha dejado de llegar [simulated]");
  // What is not one of the sentences is never changed.
  assert.equal(translateMessage("hot", "de"), "hot");
  assert.deepEqual(splitSimulated("level_dbfs -70 (simulated)"), { text: "level_dbfs -70", simulated: true });
});

test("an alarm of a simulated node ends with the one mark, however the node wrote it", () => {
  const nodes = new SimulatedNodes();
  const alarm = (message?: string) => ({ node_id: "mpx-1", code: "audio_stream_lost", severity: "warning" as const, active: true, message });
  assert.equal(nodes.mark(alarm("Simulated: gone")).message, "gone [simulated]");
  assert.equal(nodes.mark(alarm("gone")).message, "gone");
  nodes.note({ source: "mpx-1", msg_type: "node.capabilities.report", payload: { capabilities: ["simulated_readings"] } } as unknown as Envelope);
  assert.equal(nodes.mark(alarm("gone")).message, "gone [simulated]");
  assert.equal(nodes.mark(alarm(undefined)).message, "[simulated]");
  assert.ok((nodes.mark(alarm("x".repeat(256))).message ?? "").length <= 256);
  nodes.note({ source: "mpx-1", msg_type: "audio.mpx.status", payload: { simulated: false } } as unknown as Envelope);
  assert.equal(nodes.mark(alarm("gone")).message, "gone");
});

test("the language is asked for or set for the station; from the factory the messages are as the nodes wrote them", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "nexuswave-alarm-texts-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const data = await DataDir.open(folder);
  const settings = new AlarmSettingsStore(data);
  const alarms = new AlarmStore();
  const app = createApp(new NodeRegistry(), "ingest-token", undefined, undefined, undefined, undefined, { adminToken: "admin-token", backend: null },
    undefined, undefined, undefined, { alarms, commands: new CommandCenter(() => false) }, undefined, undefined, undefined, undefined,
    undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, settings);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => void server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const send = (payload: unknown, type = "node.alarm.event") => fetch(`${base}/api/v1/messages`, {
    method: "POST", headers: { authorization: "Bearer ingest-token", "content-type": "application/json" },
    body: JSON.stringify({ schema_version: "0.0.1", msg_type: type, msg_id: "1", timestamp_ms: 1, source: "mpx-1", payload }),
  });
  const first = async (query = "") => ((await (await fetch(`${base}/api/v1/alarms${query}`)).json()) as { active: Record<string, unknown>[] }).active[0];
  assert.equal((await send({ code: "audio_path_b_down", severity: "warning", active: true, message: "Simulated: no packets on network path B" })).status, 202);

  const plain = await first();
  assert.equal(plain.message, "no packets on network path B [simulated]");
  assert.equal(plain.title, undefined);
  const asked = await first("?lang=es");
  assert.equal(asked.message, "no llegan paquetes por el camino de red B [simulated]");
  assert.equal(asked.title, "Camino B del audio de red caído");
  const past = ((await (await fetch(`${base}/api/v1/alarms?lang=es`)).json()) as { history: { title?: string }[] }).history[0];
  assert.equal(past.title, "Camino B del audio de red caído");

  const put = (body: unknown, token = "admin-token") => fetch(`${base}/api/v1/alarm-settings`, {
    method: "PUT", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body),
  });
  assert.equal((await put({ message_language: "de" }, "wrong")).status, 401);
  assert.equal((await put({ message_language: "xx" })).status, 400);
  assert.equal((await put({ message_language: "de" })).status, 200);
  const station = await first();
  assert.equal(station.message, "keine Pakete auf Netzwerkpfad B [simulated]");
  assert.equal(station.title, undefined, "a client that does not ask gets the fields of the earlier contract only");
  // A language in the request comes before the one of the station.
  assert.equal((await first("?lang=en")).message, "no packets on network path B [simulated]");
  const again = new AlarmSettingsStore(data);
  await again.restore();
  assert.deepEqual(again.state, { message_language: "de" });
});
