// NEXUSWAVE-SERVER - what the server does about the alarms of the nodes: a warning held by a node, and one path down.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import assert from "node:assert/strict";
import { test } from "node:test";
import { createApp } from "../src/app";
import type { Envelope } from "../src/contracts";
import { AlarmStore, EMERGENCY_WARNING_CODE, HELD_FRESH_MS } from "../src/monitoring/alarms";
import { CommandCenter } from "../src/monitoring/commands";
import { NetworkPaths } from "../src/network/paths";
import { RdsAlerts } from "../src/rds/alerts";
import { NodeRegistry } from "../src/registry";

const NOW = Date.now();
const warning = (active: boolean) => ({ node_id: "rds-1", code: EMERGENCY_WARNING_CODE, severity: "critical" as const, active });

test("a warning the node holds by itself keeps the composed settings from ending it, while the node is heard", () => {
  const registry = new NodeRegistry();
  const alarms = new AlarmStore();
  const commands = new CommandCenter(() => false);
  const alerts = new RdsAlerts(commands);
  createApp(registry, null, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, { alarms, commands },
    undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, alerts);
  registry.record({ source: "rds-1", msg_type: "state.heartbeat" } as Envelope, NOW);
  assert.equal(alerts.isOn("rds-1", NOW), false);
  alarms.apply(warning(true), NOW);
  assert.equal(alerts.isOn("rds-1", NOW), true);
  // Settings that say nothing about the warning would end it; ending it on purpose is still possible.
  assert.deepEqual(alerts.check("rds-1", "ps = NEXUS\n", "admin", false), { status: 409, error: "warning_on" });
  assert.equal("status" in alerts.check("rds-1", "ews_alarm = off\n", "operator", false), false);
  assert.equal(alerts.isOn("rds-1", NOW + HELD_FRESH_MS + 1), false, "a node that went silent holds nothing");
  alarms.apply(warning(false), NOW);
  assert.equal(alerts.isOn("rds-1", NOW), false);
});

test("an emergency warning is not a fault of the transmitter", () => {
  const alarms = new AlarmStore();
  alarms.apply(warning(true), NOW);
  assert.equal(alarms.criticalFault("rds-1"), false);
  alarms.apply({ node_id: "rds-1", code: "chain_fault", severity: "critical", active: true }, NOW);
  assert.equal(alarms.criticalFault("rds-1"), true);
});

test("a path the node warns about is not warned about twice", () => {
  const alarms = new AlarmStore();
  const network = new NetworkPaths(alarms);
  const reading = { msg_type: "audio.mpx.status", source: "mpx-1", payload: { node_id: "mpx-1", metrics: { path_a_up: 1, path_b_up: 0 } } };
  const codes = () => alarms.list().active.map((alarm) => alarm.code).sort();
  network.addMessage(reading as unknown as Envelope, NOW);
  assert.deepEqual(codes(), ["network_path_down"]);
  alarms.apply({ node_id: "mpx-1", code: "audio_path_b_down", severity: "warning", active: true }, NOW);
  network.refresh("mpx-1", NOW);
  assert.deepEqual(codes(), ["audio_path_b_down"]);
  network.addMessage(reading as unknown as Envelope, NOW + 1000);
  assert.deepEqual(codes(), ["audio_path_b_down"]);
  alarms.apply({ node_id: "mpx-1", code: "audio_path_b_down", severity: "warning", active: false }, NOW + 2000);
  network.refresh("mpx-1", NOW + 2000);
  assert.deepEqual(codes(), ["network_path_down"]);
});
