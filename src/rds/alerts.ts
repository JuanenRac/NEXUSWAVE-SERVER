// NEXUSWAVE-SERVER - the server side of traffic messages (TMC) and emergency warnings (EWS): the two switches, both off from
// the factory, the warnings that are on, their time limit and their part of the emission log. The server only starts a
// warning for a person, with a confirmation; a warning a node holds by itself is written down, never ended from here. Nothing here switches RF on, and nothing was checked against a receiver.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import type { Alarm } from "../monitoring/alarms";
import { DEFAULT_TIMEOUT_MS, RDS_APPLY, type CommandCenter, type CommandState } from "../monitoring/commands";
import { SIMULATED_MARK } from "../monitoring/texts";
import type { DataDir } from "../storage";
import { forLive, readAlertKeys, withAlarmOff, type AlertKeys } from "./alertKeys";

export const ALERTS_FILE = "rds-alerts.json";
export const MAX_WARNINGS = 500;
/** Who the order that ends a warning at its time limit is given by. */
export const LIMIT_ACTOR = "time-limit";

export interface AlertSwitches {
  tmc: boolean;
  ews: boolean;
  /** An operator may start an alarm or a test too. */
  operator_start: boolean;
}

export type EndReason = "ended" | "expired" | "refused" | "replaced";

export interface Warning {
  sequence: number;
  node_id: string;
  state: "test" | "alarm";
  start_ms: number;
  end_ms?: number;
  end_reason?: EndReason;
  /** Seconds it may last; 0 has no limit. */
  max_s: number;
  by: string;
  ended_by?: string;
  /** The node acknowledged the order that started it. */
  answered: boolean;
  simulated: boolean;
}

interface Kept extends Warning {
  /** The settings it is on with, to send them again with the alarm off; the order that started it. */
  settings: string;
  request_id: string;
  /** The node raised it by itself: the server has no settings to end it with. */
  node_held?: boolean;
}

export type Refusal = { status: 400 | 403 | 409; error: string };

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const shown = ({ settings: _settings, request_id: _request, node_held: _held, ...warning }: Kept): Warning => warning;

/** The switches when the value is one of them or both and nothing else; null otherwise. */
export function parseAlertSwitches(value: unknown): Partial<AlertSwitches> | null {
  if (!isObject(value)) return null;
  const entries = Object.entries(value);
  return entries.length > 0 && entries.every(([key, item]) => (key === "tmc" || key === "ews" || key === "operator_start") && typeof item === "boolean")
    ? (value as Partial<AlertSwitches>)
    : null;
}

export class RdsAlerts {
  private switches: AlertSwitches = { tmc: false, ews: false, operator_start: false };
  private entries: Kept[] = [];
  private sequence = 0;
  private queue: Promise<unknown> = Promise.resolve();
  /** Whether a node is a simulated one, so that its warnings are marked. */
  simulated: (nodeId: string) => boolean = () => false;
  /** The warning of a node ended. */
  onEnd: (nodeId: string) => void = () => {};
  onSwitch: () => void = () => {};

  constructor(private readonly commands: CommandCenter, private readonly folder: DataDir | null = null) {}

  get state(): AlertSwitches {
    return { ...this.switches };
  }

  get kept(): boolean {
    return this.folder !== null;
  }

  async load(): Promise<void> {
    if (this.folder === null) return;
    const saved = await this.folder.read(ALERTS_FILE);
    if (saved === null) return;
    const { tmc, ews, operator_start: operatorStart, warnings } = saved as { tmc?: unknown; ews?: unknown; operator_start?: unknown; warnings?: unknown };
    const valid = Array.isArray(warnings) && warnings.every((item) => isObject(item) && typeof item.node_id === "string" &&
      (item.state === "test" || item.state === "alarm") && Number.isInteger(item.sequence) && Number.isInteger(item.start_ms) &&
      Number.isInteger(item.max_s) && typeof item.settings === "string" && typeof item.request_id === "string");
    if (typeof tmc !== "boolean" || typeof ews !== "boolean" || !valid) throw new Error(`${this.folder.file(ALERTS_FILE)} is not a list of RDS warnings`);
    // A file from before this switch leaves it off.
    this.switches = { tmc, ews, operator_start: operatorStart === true };
    // A warning that was on stays so: a restart of the server does not end it at the node. Its limit goes on.
    this.entries = (warnings as Kept[]).slice(-MAX_WARNINGS);
    this.sequence = this.entries.at(-1)?.sequence ?? 0;
  }

  private save(): Promise<unknown> {
    const folder = this.folder;
    if (folder === null) return Promise.resolve();
    this.queue = this.queue
      .then(() => folder.write(ALERTS_FILE, { ...this.switches, warnings: this.entries }))
      .catch((error: unknown) => console.error(error));
    return this.queue;
  }

  async change(switches: Partial<AlertSwitches>): Promise<void> {
    this.switches = { ...this.switches, ...switches };
    await this.save();
    this.onSwitch();
  }

  /** The warning the server sent that is on at a node. */
  private open(nodeId: string): Kept | undefined {
    return this.entries.find((entry) => entry.node_id === nodeId && entry.end_ms === undefined && entry.node_held !== true);
  }

  /** The warning a node raised by itself that is still on. */
  private openAtNode(nodeId: string): Kept | undefined {
    return this.entries.find((entry) => entry.node_id === nodeId && entry.end_ms === undefined && entry.node_held === true);
  }

  private add(entry: Omit<Kept, "sequence">): void {
    this.sequence += 1;
    this.entries.push({ sequence: this.sequence, ...entry });
    // The oldest that has ended goes; one that is on is never forgotten.
    const old = this.entries.findIndex((item) => item.end_ms !== undefined);
    if (this.entries.length > MAX_WARNINGS && old >= 0) this.entries.splice(old, 1);
  }

  /**
   * Writes down the alarm of an emergency warning of a node, when it changes. One the server sent is already in the log;
   * one started at the node (its panel or another program) is added with the node as its author and ends when the node
   * clears the alarm. The node raises its test as a warning and the alarm itself as critical.
   */
  async heard(alarm: Alarm, nowMs: number): Promise<void> {
    const nodeId = alarm.node_id;
    const state = !alarm.active ? null : alarm.severity === "critical" ? "alarm" : "test";
    const current = this.openAtNode(nodeId);
    if (current !== undefined && current.state === state) return;
    if (current !== undefined) this.close(current, state === null ? "ended" : "replaced", nodeId, nowMs);
    if (state !== null && this.open(nodeId) === undefined) {
      this.add({
        node_id: nodeId, state, start_ms: nowMs, max_s: 0, by: nodeId, answered: false,
        simulated: this.simulated(nodeId) || (alarm.message?.endsWith(SIMULATED_MARK) ?? false), settings: "", request_id: "", node_held: true,
      });
    } else if (current === undefined) {
      return;
    }
    await this.save();
  }

  /** A warning the node itself says it holds: started on its panel or by another program, the server did not send it. */
  held: (nodeId: string, nowMs: number) => boolean = () => false;

  /** True while a warning is on at a node: settings composed here without it would end it. */
  isOn(nodeId: string, nowMs: number = Date.now()): boolean {
    return this.open(nodeId) !== undefined || this.held(nodeId, nowMs);
  }

  /** The warnings that are on, newest first. */
  active(): Warning[] {
    return this.entries.filter((entry) => entry.end_ms === undefined && entry.node_held !== true).reverse().map(shown);
  }

  /** What the settings the server composes may carry. */
  forLive(settings: string): string {
    return forLive(settings, this.switches);
  }

  /** Whether settings that a person sends may go to the node. */
  check(nodeId: string, settings: string, role: string, confirmed: boolean): Refusal | AlertKeys {
    const keys = readAlertKeys(settings);
    if ("error" in keys) return { status: 400, error: keys.error };
    const starts = keys.alarm === "test" || keys.alarm === "alarm";
    if (starts && role === "operator" && !this.switches.operator_start) return { status: 403, error: "forbidden" };
    if (keys.tmc && !this.switches.tmc) return { status: 403, error: "tmc_disabled" };
    // Switching an alarm off is always possible, also with the warnings switched off.
    if ((starts || (keys.ews && keys.alarm !== "off")) && !this.switches.ews) return { status: 403, error: "ews_disabled" };
    if (starts && !confirmed) return { status: 409, error: "not_confirmed" };
    // Settings that leave `ews_alarm` out would end a warning without anybody saying so.
    if (keys.alarm === null && this.isOn(nodeId)) return { status: 409, error: "warning_on" };
    return keys;
  }

  private close(entry: Kept, reason: EndReason, by: string, nowMs: number): void {
    entry.end_ms = Math.max(entry.start_ms, nowMs);
    entry.end_reason = reason;
    entry.ended_by = by;
  }

  /** Writes down what was sent with the order `command`. */
  async sent(nodeId: string, settings: string, keys: AlertKeys, command: CommandState, actor: string, nowMs: number): Promise<void> {
    const current = this.open(nodeId);
    const state = keys.ews && (keys.alarm === "test" || keys.alarm === "alarm") ? keys.alarm : null;
    // Settings sent from here say what the node holds from now on.
    const atNode = this.openAtNode(nodeId);
    if (atNode !== undefined && keys.alarm !== null) this.close(atNode, state === null ? "ended" : "replaced", actor, nowMs);
    if (current !== undefined && current.state === state) {
      current.settings = settings;
      current.max_s = keys.maxMinutes * 60;
    } else {
      if (current !== undefined) this.close(current, state === null ? "ended" : "replaced", actor, nowMs);
      if (state !== null) {
        this.add({
          node_id: nodeId, state, start_ms: nowMs, max_s: keys.maxMinutes * 60, by: actor, answered: false,
          simulated: this.simulated(nodeId), settings, request_id: command.request_id,
        });
      } else if (current === undefined && atNode?.end_ms === undefined) {
        return;
      }
    }
    await this.save();
    if (current !== undefined && state === null) this.onEnd(nodeId);
  }

  private order(entry: Kept, actor: string, nowMs: number): CommandState | "no_broker" | "busy" {
    return this.commands.send(entry.node_id, RDS_APPLY, { settings: withAlarmOff(entry.settings) }, DEFAULT_TIMEOUT_MS, actor, nowMs);
  }

  /** Ends the warning of a node at the request of a person; null when there is none. */
  async end(nodeId: string, actor: string, nowMs: number): Promise<CommandState | "no_broker" | "busy" | null> {
    const entry = this.open(nodeId);
    if (entry === undefined) return null;
    const sent = this.order(entry, actor, nowMs);
    if (typeof sent === "string") return sent;
    this.close(entry, "ended", actor, nowMs);
    await this.save();
    this.onEnd(nodeId);
    return sent;
  }

  /** Takes the answers of the nodes and ends what has reached its limit. Without a broker it tries again the next time. */
  async tick(nowMs: number): Promise<void> {
    const orders = new Map(this.commands.list(nowMs).map((command) => [command.request_id, command.status]));
    const ended: string[] = [];
    let changed = false;
    for (const entry of this.entries) {
      if (entry.end_ms !== undefined) continue;
      const status = orders.get(entry.request_id);
      if (status === "rejected" || status === "failed") {
        this.close(entry, "refused", entry.node_id, nowMs);
      } else {
        if (!entry.answered && (status === "acknowledged" || status === "done")) {
          entry.answered = true;
          changed = true;
        }
        if (entry.max_s === 0 || nowMs - entry.start_ms < entry.max_s * 1000 || typeof this.order(entry, LIMIT_ACTOR, nowMs) === "string") continue;
        this.close(entry, "expired", LIMIT_ACTOR, nowMs);
      }
      ended.push(entry.node_id);
      changed = true;
    }
    if (changed) await this.save();
    for (const nodeId of ended) this.onEnd(nodeId);
  }

  /** The warnings that touch a range of time, newest first. */
  query(fromMs: number, toMs: number, limit: number): Warning[] {
    const found: Warning[] = [];
    for (let i = this.entries.length - 1; i >= 0 && found.length < limit; i -= 1) {
      const entry = this.entries[i];
      if (entry.start_ms <= toMs && (entry.end_ms ?? Number.MAX_SAFE_INTEGER) >= fromMs) found.push(shown(entry));
    }
    return found;
  }

  /** The switches go in the backup of the API with the other settings; the log does not. */
  backup() {
    return {
      key: "rds_alerts",
      read: (): unknown => (this.switches.tmc || this.switches.ews || this.switches.operator_start ? this.state : null),
      parse: (value: unknown): unknown => parseAlertSwitches(value),
      write: (parsed: unknown): Promise<void> => this.change(parsed as Partial<AlertSwitches>),
    };
  }
}
