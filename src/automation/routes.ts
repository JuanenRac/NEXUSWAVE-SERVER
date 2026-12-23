// NEXUSWAVE-SERVER - routes of the audio automation. They only select a source and a profile: nothing here reaches a node or a
// transmitter and RF is never switched on.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import express, { type Express, type Request, type RequestHandler, type Response } from "express";
import { address, allow, type Accounts } from "../accounts/guard";
import { FailureLimiter } from "../limiter";
import { MAX_OVERRIDE_MINUTES, type Automation } from "./engine";
import { parseSchedule } from "./schedule";

export interface AutomationRouteOptions {
  /** Null: automation is off. */
  automation: Automation | null;
  accounts: Accounts;
  adminToken: string | null;
  readable: RequestHandler;
  limiter?: FailureLimiter;
  /** Keeps what changed. */
  save: () => void;
}

export function registerAutomationRoutes(app: Express, options: AutomationRouteOptions): void {
  const { automation, accounts, adminToken, readable, save } = options;
  const limiter = options.limiter ?? new FailureLimiter();
  const editors = allow(accounts, adminToken, limiter, "admin", "technician");
  const operators = allow(accounts, adminToken, limiter, "admin", "technician", "operator");
  const small = express.json({ limit: 4096 });
  const large = express.json({ limit: 131_072 });
  const refuse = (response: Response, status: number, error: string): void => void response.status(status).json({ error });
  const note = (request: Request, response: Response, action: string): void =>
    accounts.audit.write({ actor: response.locals.actor as string, address: address(request), action, status: 200 });

  /** Runs a route when automation is on; otherwise there is nothing there. */
  const on = (run: (engine: Automation, request: Request, response: Response) => void) => (request: Request, response: Response): void => {
    if (automation === null) return refuse(response, 404, "not_found");
    run(automation, request, response);
  };

  app.get("/api/v1/automation", readable, (_request, response) => {
    response.json(automation === null ? { available: false, simulated: false } : automation.state());
  });

  app.get("/api/v1/automation/schedule", readable, on((engine, _request, response) => {
    response.json(engine.current());
  }));

  app.put("/api/v1/automation/schedule", editors, large, on((engine, request, response) => {
    const schedule = parseSchedule(request.body);
    if (schedule === null) return refuse(response, 400, "rejected");
    const saved = engine.save(schedule, response.locals.actor as string);
    if (saved === "conflict") return refuse(response, 409, "conflict");
    save();
    note(request, response, `automation schedule ${saved.revision}`);
    response.json(saved);
  }));

  app.get("/api/v1/automation/history", readable, on((engine, request, response) => {
    // As for the chains: what is not a whole number asks for everything that is kept.
    const after = typeof request.query.after === "string" && /^[0-9]{1,15}$/.test(request.query.after) ? Number(request.query.after) : 0;
    engine.state();
    response.json({ events: engine.events(after) });
  }));

  app.post("/api/v1/automation/override", operators, small, on((engine, request, response) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    const { source, profile, minutes, ...rest } = body;
    const timed = minutes === undefined || (Number.isInteger(minutes) && (minutes as number) >= 1 && (minutes as number) <= MAX_OVERRIDE_MINUTES);
    if (
      Array.isArray(body) || Object.keys(rest).length > 0 || typeof source !== "string" || typeof profile !== "string" || !timed ||
      !engine.select({ source, profile }, response.locals.actor as string, minutes as number | undefined)
    ) {
      return refuse(response, 400, "rejected");
    }
    save();
    note(request, response, `automation override ${source} ${profile}`);
    response.json(engine.state());
  }));

  app.post("/api/v1/automation/release", operators, on((engine, request, response) => {
    engine.release(response.locals.actor as string);
    save();
    note(request, response, "automation release");
    response.json(engine.state());
  }));
}
