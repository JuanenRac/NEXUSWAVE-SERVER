// NEXUSWAVE-SERVER - routes of the history of readings: reading it, and how long it is kept.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import express, { type Express, type RequestHandler } from "express";
import { address, allow, type Accounts } from "../accounts/guard";
import { FailureLimiter } from "../limiter";
import { MAX_RETENTION_HOURS, type HistoryControl } from "./settings";
import { DEFAULT_MAX_POINTS, DEFAULT_SPAN_MS, type History } from "./store";

/** A whole number of the query in decimal digits, the fallback when absent, or null when it is not accepted. */
function whole(value: unknown, fallback: number, min: number, max: number): number | null {
  if (value === undefined) return fallback;
  if (typeof value !== "string" || !/^[0-9]{1,15}$/.test(value)) return null;
  const found = Number(value);
  return found >= min && found <= max ? found : null;
}

export interface HistoryRouteOptions {
  history: History;
  control: HistoryControl;
  accounts: Accounts;
  adminToken: string | null;
  readable: RequestHandler;
  limiter?: FailureLimiter;
  now?: () => number;
}

export function registerHistoryRoutes(app: Express, options: HistoryRouteOptions): void {
  const { history, control, accounts, adminToken, readable, now = Date.now } = options;
  const editors = allow(accounts, adminToken, options.limiter ?? new FailureLimiter(), "admin", "technician");

  app.get("/api/v1/history-settings", readable, async (_request, response) => {
    response.json(await control.read());
  });
  app.put("/api/v1/history-settings", editors, express.json({ limit: 4096 }), async (request, response) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    const hours = body.retention_hours;
    if (
      Array.isArray(body) || Object.keys(body).length !== 1 || !Number.isInteger(hours) || (hours as number) < 0 ||
      (hours as number) > MAX_RETENTION_HOURS || !(await control.change(hours as number, now()))
    ) {
      response.status(400).json({ error: "rejected" });
      return;
    }
    accounts.audit.write({ actor: response.locals.actor as string, address: address(request), action: `history retention ${hours}`, status: 200 });
    response.json(await control.read());
  });
  app.get("/api/v1/history", readable, (_request, response) => {
    response.json(history.index(now()));
  });
  app.get("/api/v1/history/:node_id", readable, (request, response) => {
    const moment = now();
    const to = whole(request.query.to_ms, moment, 0, Number.MAX_SAFE_INTEGER);
    const from = to === null ? null : whole(request.query.from_ms, Math.max(0, to - DEFAULT_SPAN_MS), 0, Number.MAX_SAFE_INTEGER);
    const points = whole(request.query.max_points, DEFAULT_MAX_POINTS, 10, 2000);
    if (to === null || from === null || points === null || from >= to) {
      response.status(400).json({ error: "rejected" });
      return;
    }
    const found = history.query(String(request.params.node_id), from, to, points, moment);
    if (found === null) {
      response.status(404).json({ error: "not_found" });
      return;
    }
    response.json(found);
  });
}
