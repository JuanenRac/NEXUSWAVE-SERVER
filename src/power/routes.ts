// NEXUSWAVE-SERVER - the power timetables: kept, run and served. A fault, an open interlock or mute of the node come before
// the timetable. With `send` on, the level goes to the node as transmitter.power.set; no order here switches RF on.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import express, { type Express, type RequestHandler } from "express";
import { address, allow, type Accounts } from "../accounts/guard";
import type { Envelope } from "../contracts";
import { FailureLimiter } from "../limiter";
import { DEFAULT_TIMEOUT_MS, MAX_TIMEOUT_MS, MIN_TIMEOUT_MS, POWER_SET, type CommandCenter, type CommandState } from "../monitoring/commands";
import { clockKnown } from "../rds/templates";
import type { DataDir } from "../storage";
import { FRESH_MS, holdOf, MAX_REPORTS, parsePowerControl, parseReport, type Hold, type NodeReport } from "./node";
import { advance, emptyPower, MAX_POWER_W, nextPower, noLevel, parsePower, powerAt, type Level, type PowerProgramme, type PowerReason } from "./schedule";

const FILE = "power-schedules.json";
const CHANGES_FILE = "power-changes.json";
const MAX_NODES = 32;
/** Nodes whose capabilities are remembered; as many as the list of nodes holds. */
const MAX_ANNOUNCED = 256;
const MAX_CHANGES = 100;
const NODE_ID = /^[a-z0-9][a-z0-9-]{0,62}$/;
/** While a ramp goes up, the node gets an order no more often than this. */
export const RAMP_SEND_MS = 5000;
/** After an order without an answer, or with another power reported back. */
export const RETRY_MS = 30_000;
/** After an order the node refused. */
export const REFUSED_RETRY_MS = 60_000;
const REASONS = ["override", "slot", "default", "fault", "interlock", "mute"] as const;

export interface PowerChange {
  at_ms: number;
  power_w: number;
  reason: PowerReason | Hold;
}

/** How the timetables reach the nodes. Without it nothing is sent and only the reports and the operator hold a level. */
export interface PowerLink {
  send: (nodeId: string, powerW: number, nowMs: number) => CommandState | "no_broker" | "busy";
  command: (requestId: string, nowMs: number) => CommandState | undefined;
  online: (nodeId: string, nowMs: number) => boolean;
  critical: (nodeId: string) => boolean;
}

interface Sent {
  power_w: number;
  at_ms: number;
  request_id: string;
}

interface Entry {
  programme: PowerProgramme;
  level: Level;
  changes: PowerChange[];
  sent: Sent | null;
}

/** A power asked for above the maximum of the node, and the maximum it was limited to. */
export interface Limited {
  requested_w: number;
  max_w: number;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isChange = (value: unknown): value is PowerChange =>
  isObject(value) && Number.isSafeInteger(value.at_ms) && typeof value.power_w === "number" && Number.isFinite(value.power_w) &&
  (REASONS as readonly unknown[]).includes(value.reason);

export class PowerSchedules {
  private readonly nodes = new Map<string, Entry>();
  private readonly reports = new Map<string, NodeReport>();
  private readonly powerControl = new Map<string, boolean>();
  /** The maximum each node last reported; kept when the report itself is forgotten. */
  private readonly maxima = new Map<string, number>();
  private changed = false;
  private writing: Promise<unknown> = Promise.resolve();

  constructor(private readonly folder: DataDir | null = null, private readonly link: PowerLink | null = null) {}

  async load(): Promise<void> {
    const saved = this.folder ? await this.folder.read(FILE) : null;
    if (saved === null) return;
    const changes = await this.folder?.read(CHANGES_FILE);
    for (const [nodeId, value] of Object.entries(saved as Record<string, unknown>)) {
      const programme = parsePower(value);
      if (programme === null) throw new Error(`${this.folder?.file(FILE)} is not a list of power timetables`);
      const kept = isObject(changes) ? changes[nodeId] : undefined;
      this.nodes.set(nodeId, this.entry(programme, Array.isArray(kept) ? kept.filter(isChange).slice(0, MAX_CHANGES) : []));
    }
  }

  private entry(programme: PowerProgramme, changes: PowerChange[] = [], level: Level = noLevel()): Entry {
    return { programme, level, changes, sent: null };
  }

  private write(): Promise<unknown> {
    return this.folder?.write(FILE, Object.fromEntries([...this.nodes].map(([id, entry]) => [id, entry.programme]))) ?? Promise.resolve();
  }

  /** Saving a timetable also forgets what the node had reported, so that an old fault does not hold it for ever. */
  async set(nodeId: string, programme: PowerProgramme, nowMs: number): Promise<boolean> {
    const before = this.nodes.get(nodeId);
    if (before === undefined && this.nodes.size >= MAX_NODES) return false;
    this.reports.delete(nodeId);
    this.nodes.set(nodeId, this.entry(programme, before?.changes, before?.level));
    this.tick(nowMs);
    await Promise.all([this.write(), this.writing]);
    return true;
  }

  /** Takes the transmitter.status of a node, and from its capabilities whether it takes power orders; anything else is left. */
  addMessage(message: Envelope, nowMs: number): void {
    const control = parsePowerControl(message);
    if (control !== null) {
      if (this.powerControl.has(message.source) || this.powerControl.size < MAX_ANNOUNCED) this.powerControl.set(message.source, control);
      return;
    }
    const report = parseReport(message, nowMs);
    if (report === null || (!this.reports.has(message.source) && this.reports.size >= MAX_REPORTS)) return;
    this.reports.set(message.source, report);
    if (report.max_w !== null && report.max_w > 0) this.maxima.set(message.source, report.max_w);
    else if (report.max_w === 0) this.maxima.delete(message.source);
  }

  /** The timetable as it runs: never over the maximum of the node. */
  private effective(nodeId: string, programme: PowerProgramme): PowerProgramme {
    const nodeMax = this.maxima.get(nodeId);
    return nodeMax === undefined || nodeMax >= programme.max_w ? programme : { ...programme, max_w: nodeMax };
  }

  /** What a power is limited to by the maximum of the node, or null when the node takes it as it is. */
  limit(nodeId: string, wantedW: number): Limited | null {
    const nodeMax = this.maxima.get(nodeId);
    return nodeMax === undefined || wantedW <= nodeMax ? null : { requested_w: wantedW, max_w: nodeMax };
  }

  private hold(nodeId: string, programme: PowerProgramme, nowMs: number): Hold | null {
    return holdOf(this.reports.get(nodeId), this.link?.critical(nodeId) === true, programme.mute, nowMs);
  }

  /** One turn of the clock. A timetable that is off asks for nothing. */
  tick(nowMs: number): void {
    for (const [nodeId, entry] of this.nodes) {
      if (!entry.programme.enabled) {
        entry.level = noLevel();
        entry.sent = null;
        continue;
      }
      const target = entry.level.target_w;
      const hold = this.hold(nodeId, entry.programme, nowMs);
      // A held node goes to zero at once; when it is released the level comes back with the ramp.
      entry.level = hold === null ? advance(this.effective(nodeId, entry.programme), entry.level, nowMs) : { level_w: 0, target_w: 0, from_w: 0, since_ms: nowMs };
      const now = entry.level.target_w;
      if (now !== target && now !== null) {
        const reason = hold ?? powerAt(entry.programme, new Date(nowMs)).reason;
        const last = entry.changes[0];
        // After a restart the same level is not a change.
        if (last === undefined || last.power_w !== now || last.reason !== reason) {
          entry.changes.unshift({ at_ms: nowMs, power_w: now, reason });
          entry.changes.length = Math.min(entry.changes.length, MAX_CHANGES);
          this.changed = true;
        }
      }
      this.deliver(nodeId, entry, nowMs);
    }
    if (this.changed && this.folder !== null) {
      this.changed = false;
      this.writing = this.folder
        .write(CHANGES_FILE, Object.fromEntries([...this.nodes].map(([id, entry]) => [id, entry.changes])))
        .catch((error: unknown) => {
          this.changed = true;
          console.error(error);
        });
    }
  }

  private deliver(nodeId: string, entry: Entry, nowMs: number): void {
    const { programme, level, sent } = entry;
    if (!programme.send || this.link === null || level.level_w === null || !this.link.online(nodeId, nowMs)) return;
    const wanted = level.level_w;
    if (sent !== null) {
      const status = this.link.command(sent.request_id, nowMs)?.status;
      const lower = wanted < sent.power_w - 0.05;
      const age = nowMs - sent.at_ms;
      if (Math.abs(wanted - sent.power_w) < 0.05) {
        const report = this.reports.get(nodeId);
        const reported = report !== undefined && report.reported_ms > sent.at_ms && report.setpoint_w !== null ? report.setpoint_w : null;
        // A node that restarted lost the setpoint: what it reports is not what it was told (its own maximum apart).
        const lost = status === "done" && reported !== null && Math.abs(reported - Math.min(wanted, report?.max_w || wanted)) >= 0.5;
        const unanswered = status === "timed_out" || lost;
        const refused = status === "rejected" || status === "failed";
        if (!(unanswered && age >= RETRY_MS) && !(refused && age >= REFUSED_RETRY_MS)) return;
      } else if (!lower) {
        // Going up waits for the answer of the order before it, and a ramp does not flood the node.
        if (status === "sent" || status === "acknowledged") return;
        if (wanted !== level.target_w && age < RAMP_SEND_MS) return;
      }
    }
    const order = this.link.send(nodeId, wanted, nowMs);
    if (typeof order !== "string") entry.sent = { power_w: wanted, at_ms: nowMs, request_id: order.request_id };
  }

  /** Whether the timetable of a node is the one that sends its power, and what holds it. */
  control(nodeId: string, nowMs: number): { timetable: boolean; hold: Hold | null } {
    const programme = this.nodes.get(nodeId)?.programme ?? emptyPower();
    return { timetable: programme.enabled && programme.send, hold: this.hold(nodeId, programme, nowMs) };
  }

  status(nodeId: string, nowMs: number) {
    const entry = this.nodes.get(nodeId) ?? this.entry(emptyPower());
    const now = new Date(nowMs);
    const on = entry.programme.enabled && clockKnown(now);
    const hold = this.hold(nodeId, entry.programme, nowMs);
    const limited = on && hold === null ? this.limit(nodeId, powerAt(entry.programme, now).power_w) : null;
    const report = this.reports.get(nodeId);
    const order = entry.sent === null ? undefined : this.link?.command(entry.sent.request_id, nowMs);
    return {
      programme: entry.programme,
      level_w: entry.level.level_w,
      reason: entry.programme.enabled && hold !== null ? hold : on ? powerAt(entry.programme, now).reason : null,
      next: on && hold === null ? nextPower(this.effective(nodeId, entry.programme), now) : null,
      ...(limited === null ? {} : { limited }),
      clock_ok: clockKnown(now),
      // False only with a report of a node that measures.
      simulated: report === undefined || report.simulated,
      node: report === undefined ? null
        : { ...report, power_control: this.powerControl.get(nodeId) ?? null, stale: nowMs - report.reported_ms > FRESH_MS },
      order: entry.sent === null ? null : {
        power_w: entry.sent.power_w,
        sent_ms: entry.sent.at_ms,
        status: order?.status ?? null,
        ...(order?.reason === undefined ? {} : { reason: order.reason }),
      },
      changes: entry.changes,
    };
  }

  /** The timetables as the encrypted backup carries them, by node. */
  backup() {
    const read = (): Record<string, PowerProgramme> | null =>
      this.nodes.size === 0 ? null : Object.fromEntries([...this.nodes].map(([id, entry]) => [id, entry.programme]));
    const parse = (value: unknown): Map<string, PowerProgramme> | null => {
      if (!isObject(value)) return null;
      const found = new Map<string, PowerProgramme>();
      for (const [nodeId, item] of Object.entries(value)) {
        const programme = parsePower(item);
        if (programme === null || !NODE_ID.test(nodeId) || found.size >= MAX_NODES) return null;
        found.set(nodeId, programme);
      }
      return found;
    };
    const write = async (parsed: unknown): Promise<void> => {
      const before = new Map(this.nodes);
      this.nodes.clear();
      for (const [nodeId, programme] of parsed as Map<string, PowerProgramme>) {
        this.nodes.set(nodeId, this.entry(programme, before.get(nodeId)?.changes));
      }
      await this.write();
    };
    return { key: "power", read, parse, write };
  }
}

export function registerPowerRoutes(app: Express, options: {
  power: PowerSchedules;
  commands: CommandCenter;
  accounts: Accounts;
  adminToken: string | null;
  readable: RequestHandler;
  limiter?: FailureLimiter;
  now?: () => number;
}): void {
  const { power, commands, accounts, adminToken, readable, now = Date.now } = options;
  // Whoever may restart equipment may change its power; an operator may not.
  const editors = allow(accounts, adminToken, options.limiter ?? new FailureLimiter(), "admin", "technician");
  const path = "/api/v1/nodes/:node_id/power-schedule";

  app.get(path, readable, (request, response) => {
    const nodeId = String(request.params.node_id);
    if (!NODE_ID.test(nodeId)) return void response.status(404).json({ error: "not_found" });
    response.json(power.status(nodeId, now()));
  });

  app.put(path, editors, express.json({ limit: 32 * 1024 }), async (request, response) => {
    const nodeId = String(request.params.node_id);
    const programme = parsePower(request.body);
    if (!NODE_ID.test(nodeId) || programme === null) return void response.status(400).json({ error: "rejected" });
    if (!(await power.set(nodeId, programme, now()))) return void response.status(409).json({ error: "full" });
    accounts.audit.write({
      actor: response.locals.actor as string,
      address: address(request),
      action: `power timetable ${programme.enabled ? "on" : "off"}, maximum ${programme.max_w} W${programme.mute ? ", muted" : ""}`,
      status: 200,
      target: nodeId,
    });
    response.json(power.status(nodeId, now()));
  });

  // One power setpoint by hand, limited to the maximum the node reported. The node applies its own maximum too and answers.
  app.post("/api/v1/nodes/:node_id/power", editors, express.json({ limit: 1024 }), (request, response) => {
    const nodeId = String(request.params.node_id);
    const input = (request.body ?? {}) as Record<string, unknown>;
    const { power_w: wanted, timeout_ms: timeout = DEFAULT_TIMEOUT_MS } = input;
    if (
      !NODE_ID.test(nodeId) || Object.keys(input).some((key) => key !== "power_w" && key !== "timeout_ms") ||
      typeof wanted !== "number" || !Number.isFinite(wanted) || wanted < 0 || wanted > MAX_POWER_W ||
      typeof timeout !== "number" || !Number.isInteger(timeout) || timeout < MIN_TIMEOUT_MS || timeout > MAX_TIMEOUT_MS
    ) {
      return void response.status(400).json({ error: "rejected" });
    }
    const { timetable, hold } = power.control(nodeId, now());
    // A timetable that sends would undo it: a choice by hand is made there, with its override.
    if (timetable) return void response.status(409).json({ error: "timetable" });
    if (hold !== null && wanted > 0) return void response.status(409).json({ error: hold });
    // Above the maximum of the node the order goes with that maximum, and the answer says so.
    const limited = power.limit(nodeId, wanted);
    const asked = limited === null ? wanted : limited.max_w;
    const sent = commands.send(nodeId, POWER_SET, { power_w: asked }, timeout, response.locals.actor as string, now());
    if (sent === "no_broker") return void response.status(503).json({ error: "no_broker" });
    if (sent === "busy") return void response.status(409).json({ error: "busy" });
    accounts.audit.write({
      actor: response.locals.actor as string,
      address: address(request),
      action: `command ${POWER_SET} ${asked} W${limited === null ? "" : `, limited from ${wanted} W`}`,
      status: 202,
      target: nodeId,
    });
    response.status(202).json(limited === null ? sent : { ...sent, limited });
  });
}
