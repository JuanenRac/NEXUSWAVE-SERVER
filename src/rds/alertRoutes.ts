// NEXUSWAVE-SERVER - routes of the switches of traffic messages and emergency warnings, and the end of a warning.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import express, { type Express, type Request, type RequestHandler, type Response } from "express";
import { address, allow, type Accounts } from "../accounts/guard";
import { FailureLimiter } from "../limiter";
import { parseAlertSwitches, type RdsAlerts } from "./alerts";

const NODE_ID = /^[a-z0-9][a-z0-9-]{0,62}$/;

export function registerAlertRoutes(app: Express, options: {
  alerts: RdsAlerts;
  accounts: Accounts;
  adminToken: string | null;
  readable: RequestHandler;
  limiter?: FailureLimiter;
  now?: () => number;
}): void {
  const { alerts, accounts, adminToken, readable, now = Date.now } = options;
  const limiter = options.limiter ?? new FailureLimiter();
  const admins = allow(accounts, adminToken, limiter, "admin");
  const operators = allow(accounts, adminToken, limiter, "admin", "technician", "operator");
  const note = (request: Request, response: Response, action: string, status: number, target: string): void =>
    accounts.audit.write({ actor: response.locals.actor as string, address: address(request), action, status, target });
  const answer = (): object => ({ ...alerts.state, kept: alerts.kept, active: alerts.active() });

  app.get("/api/v1/rds-alerts", readable, async (_request, response) => {
    await alerts.tick(now());
    response.json(answer());
  });

  app.put("/api/v1/rds-alerts", admins, express.json({ limit: 1024 }), async (request, response) => {
    const switches = parseAlertSwitches(request.body);
    if (switches === null) return void response.status(400).json({ error: "rejected" });
    await alerts.change(switches);
    note(request, response, `rds tmc ${alerts.state.tmc ? "on" : "off"}, ews ${alerts.state.ews ? "on" : "off"}, operator start ${alerts.state.operator_start ? "on" : "off"}`, 200, "rds-alerts");
    response.json(answer());
  });

  app.post("/api/v1/nodes/:node_id/rds-warning/end", operators, async (request, response) => {
    const nodeId = String(request.params.node_id);
    const sent = NODE_ID.test(nodeId) ? await alerts.end(nodeId, response.locals.actor as string, now()) : null;
    if (sent === null) return void response.status(404).json({ error: "not_found" });
    if (typeof sent === "string") return void response.status(sent === "busy" ? 409 : 503).json({ error: sent });
    note(request, response, "end rds warning", 202, nodeId);
    response.status(202).json(sent);
  });
}
