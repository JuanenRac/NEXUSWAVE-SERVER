// NEXUSWAVE-SERVER - active alarms and their history, from the node.alarm.event messages.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import type { Envelope } from "../contracts";

export const SEVERITIES = ["info", "warning", "critical"] as const;
export type Severity = (typeof SEVERITIES)[number];

/** The alarm of an RDS node that holds an emergency warning or its test, however it was started. */
export const EMERGENCY_WARNING_CODE = "rds_emergency_warning";
/** A node silent for longer than this holds nothing with an alarm it raised. */
export const HELD_FRESH_MS = 180_000;

export const MAX_ACTIVE_ALARMS = 1024;
export const MAX_HISTORY = 500;
const NODE_ID = /^[a-z0-9][a-z0-9-]{0,62}$/;
const CODE = /^[a-z0-9_]{1,64}$/;
const KINDS = ["raised", "acknowledged", "cleared"] as const;

export interface Alarm {
  node_id: string;
  code: string;
  severity: Severity;
  active: boolean;
  message?: string;
}

export interface AlarmState {
  node_id: string;
  code: string;
  severity: Severity;
  message?: string;
  acknowledged: boolean;
  acknowledged_by?: string;
  since_ms: number;
  updated_ms: number;
}

export interface HistoryEntry {
  node_id: string;
  code: string;
  severity: Severity;
  kind: (typeof KINDS)[number];
  at_ms: number;
  actor?: string;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isTime = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const isSeverity = (value: unknown): value is Severity => (SEVERITIES as readonly unknown[]).includes(value);
const isText = (value: unknown): value is string | undefined => value === undefined || (typeof value === "string" && value.length <= 256);
const isKey = (value: Record<string, unknown>): boolean =>
  typeof value.node_id === "string" && NODE_ID.test(value.node_id) && typeof value.code === "string" && CODE.test(value.code) && isSeverity(value.severity);

/** The alarm of a node.alarm.event message, or null when its payload is not one. The node is `node_id`, or else the source. */
export function parseAlarm(message: Envelope): Alarm | null {
  const { code, severity, active, message: text, node_id, ...rest } = message.payload;
  if (Object.keys(rest).length > 0) return null;
  const node = node_id === undefined ? message.source : node_id;
  if (typeof node !== "string" || !NODE_ID.test(node)) return null;
  if (typeof code !== "string" || !CODE.test(code) || !isSeverity(severity) || typeof active !== "boolean" || !isText(text)) return null;
  return { node_id: node, code, severity, active, ...(text === undefined ? {} : { message: text }) };
}

/** Node ids and codes hold no blank, so the pair cannot be read two ways. */
const keyOf = (node_id: string, code: string): string => `${node_id} ${code}`;

export class AlarmStore {
  private readonly active = new Map<string, AlarmState>();
  private history: HistoryEntry[] = [];

  private note(state: AlarmState, kind: HistoryEntry["kind"], at_ms: number, actor?: string): void {
    this.history.unshift({ node_id: state.node_id, code: state.code, severity: state.severity, kind, at_ms, ...(actor === undefined ? {} : { actor }) });
    this.history.length = Math.min(this.history.length, MAX_HISTORY);
  }

  /** Takes one alarm; true when something changed that a reader would see in the history or the list. */
  apply(alarm: Alarm, nowMs: number): boolean {
    const key = keyOf(alarm.node_id, alarm.code);
    const known = this.active.get(key);
    if (!alarm.active) {
      if (known === undefined) return false;
      this.active.delete(key);
      this.note({ ...known, severity: alarm.severity }, "cleared", nowMs);
      return true;
    }
    if (known === undefined && this.active.size >= MAX_ACTIVE_ALARMS) return false;
    const sameSeverity = known?.severity === alarm.severity;
    const state: AlarmState = {
      node_id: alarm.node_id,
      code: alarm.code,
      severity: alarm.severity,
      ...(alarm.message === undefined ? {} : { message: alarm.message }),
      // An alarm that gets worse or better has to be looked at again.
      acknowledged: sameSeverity ? (known as AlarmState).acknowledged : false,
      ...(sameSeverity && known?.acknowledged_by !== undefined ? { acknowledged_by: known.acknowledged_by } : {}),
      since_ms: known?.since_ms ?? nowMs,
      updated_ms: nowMs,
    };
    this.active.set(key, state);
    if (!sameSeverity) this.note(state, "raised", nowMs);
    return !sameSeverity;
  }

  /** The alarm after acknowledging it (also when it already was), or null when it is not active. */
  acknowledge(node_id: string, code: string, actor: string, nowMs: number): AlarmState | null {
    const state = this.active.get(keyOf(node_id, code));
    if (state === undefined) return null;
    if (!state.acknowledged) {
      state.acknowledged = true;
      state.acknowledged_by = actor;
      this.note(state, "acknowledged", nowMs, actor);
    }
    return { ...state };
  }

  /**
   * Whether a critical alarm of a node is a fault that stops its transmitter. An emergency warning on air is critical for
   * the people reading the alarms, and is no reason to take the power off.
   */
  criticalFault(node_id: string): boolean {
    return [...this.active.values()].some((state) => state.node_id === node_id && state.severity === "critical" && state.code !== EMERGENCY_WARNING_CODE);
  }

  has(node_id: string, code: string): boolean {
    return this.active.has(keyOf(node_id, code));
  }

  /** Active alarms, the worst and then the newest first; the history, newest first. */
  list(): { active: AlarmState[]; history: HistoryEntry[] } {
    const rank = (state: AlarmState): number => SEVERITIES.indexOf(state.severity);
    const active = [...this.active.values()]
      .sort((a, b) => rank(b) - rank(a) || b.since_ms - a.since_ms || (a.node_id < b.node_id ? -1 : 1))
      .map((state) => ({ ...state }));
    return { active, history: this.history.map((entry) => ({ ...entry })) };
  }

  /** Takes a stored list; entries that are not valid are left out. */
  restore(value: unknown): void {
    this.active.clear();
    this.history = [];
    if (!isObject(value)) return;
    for (const item of Array.isArray(value.active) ? value.active.slice(0, MAX_ACTIVE_ALARMS) : []) {
      if (!isObject(item) || !isKey(item) || typeof item.acknowledged !== "boolean" || !isTime(item.since_ms) || !isTime(item.updated_ms) || !isText(item.message) || !isText(item.acknowledged_by)) continue;
      const state = item as unknown as AlarmState;
      this.active.set(keyOf(state.node_id, state.code), { ...state });
    }
    for (const item of Array.isArray(value.history) ? value.history.slice(0, MAX_HISTORY) : []) {
      if (!isObject(item) || !isKey(item) || !(KINDS as readonly unknown[]).includes(item.kind) || !isTime(item.at_ms) || !isText(item.actor)) continue;
      this.history.push({ ...(item as unknown as HistoryEntry) });
    }
  }
}
