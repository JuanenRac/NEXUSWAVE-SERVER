// NEXUSWAVE-SERVER - the power timetables: kept, run and served. Simulation: no node takes a power order yet, so nothing is sent.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import express, { type Express, type RequestHandler } from "express";
import { address, allow, type Accounts } from "../accounts/guard";
import { FailureLimiter } from "../limiter";
import { clockKnown } from "../rds/templates";
import type { DataDir } from "../storage";
import { advance, emptyPower, nextPower, noLevel, parsePower, powerAt, type Level, type PowerProgramme } from "./schedule";

const FILE = "power-schedules.json";
const MAX_NODES = 32;
const MAX_CHANGES = 100;
const NODE_ID = /^[a-z0-9][a-z0-9-]{0,62}$/;

export interface PowerChange {
  at_ms: number;
  power_w: number;
}

interface Entry {
  programme: PowerProgramme;
  level: Level;
  changes: PowerChange[];
}

export class PowerSchedules {
  private readonly nodes = new Map<string, Entry>();

  constructor(private readonly folder: DataDir | null = null) {}

  async load(): Promise<void> {
    const saved = this.folder ? await this.folder.read(FILE) : null;
    if (saved === null) return;
    for (const [nodeId, value] of Object.entries(saved as Record<string, unknown>)) {
      const programme = parsePower(value);
      if (programme === null) throw new Error(`${this.folder?.file(FILE)} is not a list of power timetables`);
      this.nodes.set(nodeId, { programme, level: noLevel(), changes: [] });
    }
  }

  async set(nodeId: string, programme: PowerProgramme, nowMs: number): Promise<boolean> {
    const before = this.nodes.get(nodeId);
    if (before === undefined && this.nodes.size >= MAX_NODES) return false;
    this.nodes.set(nodeId, { programme, level: before?.level ?? noLevel(), changes: before?.changes ?? [] });
    this.tick(nowMs);
    await this.folder?.write(FILE, Object.fromEntries([...this.nodes].map(([id, entry]) => [id, entry.programme])));
    return true;
  }

  /** One turn of the clock. A timetable that is off asks for nothing. */
  tick(nowMs: number): void {
    for (const entry of this.nodes.values()) {
      if (!entry.programme.enabled) {
        entry.level = noLevel();
        continue;
      }
      const target = entry.level.target_w;
      entry.level = advance(entry.programme, entry.level, nowMs);
      if (entry.level.target_w !== target && entry.level.target_w !== null) {
        entry.changes.unshift({ at_ms: nowMs, power_w: entry.level.target_w });
        entry.changes.length = Math.min(entry.changes.length, MAX_CHANGES);
      }
    }
  }

  status(nodeId: string, nowMs: number) {
    const entry = this.nodes.get(nodeId) ?? { programme: emptyPower(), level: noLevel(), changes: [] };
    const now = new Date(nowMs);
    const on = entry.programme.enabled && clockKnown(now);
    return {
      programme: entry.programme,
      level_w: entry.level.level_w,
      reason: on ? powerAt(entry.programme, now).reason : null,
      next: on ? nextPower(entry.programme, now) : null,
      clock_ok: clockKnown(now),
      // No node reports a power or takes an order for it.
      simulated: true,
      changes: entry.changes,
    };
  }
}

export function registerPowerRoutes(app: Express, options: {
  power: PowerSchedules;
  accounts: Accounts;
  adminToken: string | null;
  readable: RequestHandler;
  limiter?: FailureLimiter;
  now?: () => number;
}): void {
  const { power, accounts, adminToken, readable, now = Date.now } = options;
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
      action: `power timetable ${programme.enabled ? "on" : "off"}, maximum ${programme.max_w} W`,
      status: 200,
      target: nodeId,
    });
    response.json(power.status(nodeId, now()));
  });
}
