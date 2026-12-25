// NEXUSWAVE-SERVER - what the node of a transmitter reports and what holds its power at zero.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import type { Envelope } from "../contracts";

export const MAX_REPORTS = 32;
/** A report older than this is shown as old and holds nothing any more: the node is silent about its transmitter. */
export const FRESH_MS = 180_000;

export interface NodeReport {
  reported_ms: number;
  simulated: boolean;
  power_w: number | null;
  setpoint_w: number | null;
  max_w: number | null;
  fault: boolean;
  interlock_open: boolean;
  muted: boolean;
  frequency_mhz: number | null;
}

export type Hold = "fault" | "interlock" | "mute";

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** The report of a transmitter.status message of a node, or null when it is not one. */
export function parseReport(message: Envelope, nowMs: number): NodeReport | null {
  const { node_id, metrics, simulated } = message.payload;
  if (message.msg_type !== "transmitter.status" || node_id !== message.source || !isObject(metrics)) return null;
  const figure = (name: string): number | null => {
    const value = metrics[name];
    return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
  };
  return {
    reported_ms: nowMs,
    simulated: simulated === true,
    power_w: figure("forward_power_w"),
    setpoint_w: figure("power_setpoint_w"),
    max_w: figure("power_max_w"),
    fault: figure("fault_active") === 1,
    interlock_open: figure("interlock_open") === 1,
    muted: figure("muted") === 1,
    frequency_mhz: figure("frequency_mhz"),
  };
}

/** Whether a node takes power orders, from its node.capabilities.report, or null when the message is not one. */
export function parsePowerControl(message: Envelope): boolean | null {
  const { node_id, capabilities } = message.payload;
  if (message.msg_type !== "node.capabilities.report" || node_id !== message.source || !Array.isArray(capabilities)) return null;
  return capabilities.includes("transmitter.power.set");
}

/**
 * What comes before the timetable: a fault, then the interlock, then mute (of the node or chosen by the operator). What a
 * node reported, and its critical alarms, hold only while its report is fresh: once it goes silent the timetable resumes by
 * itself, without waiting for a good report. The interlock protects at the node, which refuses power while it is open.
 */
export function holdOf(report: NodeReport | undefined, criticalAlarm: boolean, mute: boolean, nowMs: number): Hold | null {
  const silent = report !== undefined && nowMs - report.reported_ms > FRESH_MS;
  const heard = silent ? undefined : report;
  if ((criticalAlarm && !silent) || heard?.fault) return "fault";
  if (heard?.interlock_open) return "interlock";
  return mute || heard?.muted ? "mute" : null;
}
