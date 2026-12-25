// NEXUSWAVE-SERVER - the route of the emission log. It only reads.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import express, { type Express, type RequestHandler } from "express";
import { address, allow, type Accounts } from "../accounts/guard";
import type { Automation } from "../automation/engine";
import { FailureLimiter } from "../limiter";
import type { RdsAlerts } from "../rds/alerts";
import type { EmissionLog } from "./log";
import type { SilenceLog } from "./silence";

export const DEFAULT_LIMIT = 200;

/** A whole number of the query in decimal digits, the fallback when absent, or null when it is not accepted. */
function whole(value: unknown, fallback: number, min: number, max: number): number | null {
  if (value === undefined) return fallback;
  if (typeof value !== "string" || !/^[0-9]{1,15}$/.test(value)) return null;
  const found = Number(value);
  return found >= min && found <= max ? found : null;
}

export function registerEmissionRoutes(app: Express, options: {
  log: EmissionLog;
  silence: SilenceLog;
  alerts: RdsAlerts;
  automation: Automation | null;
  readable: RequestHandler;
  accounts: Accounts;
  adminToken: string | null;
  limiter?: FailureLimiter;
}): void {
  const { log, silence, alerts, automation, readable, accounts, adminToken } = options;
  const editors = allow(accounts, adminToken, options.limiter ?? new FailureLimiter(), "admin", "technician");

  app.get("/api/v1/emission/settings", readable, (_request, response) => {
    response.json({ silence_log: silence.enabled });
  });

  app.put("/api/v1/emission/settings", editors, express.json({ limit: 1024 }), async (request, response) => {
    const input = (request.body ?? {}) as Record<string, unknown>;
    if (typeof input.silence_log !== "boolean" || Object.keys(input).length !== 1) return void response.status(400).json({ error: "rejected" });
    await silence.setEnabled(input.silence_log, Date.now());
    accounts.audit.write({
      actor: response.locals.actor as string,
      address: address(request),
      action: `silence log ${input.silence_log ? "on" : "off"}`,
      status: 200,
      target: "emission",
    });
    response.json({ silence_log: silence.enabled });
  });

  app.get("/api/v1/emission", readable, (request, response) => {
    const from = whole(request.query.from_ms, 0, 0, Number.MAX_SAFE_INTEGER);
    const to = whole(request.query.to_ms, Number.MAX_SAFE_INTEGER, 0, Number.MAX_SAFE_INTEGER);
    const limit = whole(request.query.limit, DEFAULT_LIMIT, 1, 5000);
    if (from === null || to === null || limit === null || from > to) {
      response.status(400).json({ error: "rejected" });
      return;
    }
    // The rules are applied first, so that the period going on is the one of now.
    automation?.state();
    response.json({ available: automation !== null, simulated: automation?.simulated === true, entries: log.query(from, to, limit), silences: silence.query(from, to, limit), warnings: alerts.query(from, to, limit) });
  });
}
