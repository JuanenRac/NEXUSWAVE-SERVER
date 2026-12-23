// NEXUSWAVE-SERVER - routes of the main and backup chains. An order only changes which leg is selected: nothing here reaches a
// transmitter and RF is never switched on.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import express, { type Express, type Request, type RequestHandler, type Response } from "express";
import { address, allow, type Accounts } from "../accounts/guard";
import { FailureLimiter } from "../limiter";
import { isLeg, type RedundancyController } from "./controller";
import type { Redundancy } from "./source";

export interface RedundancyRouteOptions {
  redundancy: Redundancy;
  accounts: Accounts;
  adminToken: string | null;
  readable: RequestHandler;
  limiter?: FailureLimiter;
}

export function registerRedundancyRoutes(app: Express, options: RedundancyRouteOptions): void {
  const { redundancy, accounts, adminToken, readable } = options;
  const operators = allow(accounts, adminToken, options.limiter ?? new FailureLimiter(), "admin", "technician", "operator");
  const small = express.json({ limit: 4096 });
  const missing = (response: Response): void => void response.status(404).json({ error: "not_found" });

  /** Runs one order on the chain of the path, writes it to the audit log and answers the state after it. */
  const order = (request: Request, response: Response, action: string, run: (chain: RedundancyController, by: string, nowMs: number) => void): void => {
    const found = redundancy.find(String(request.params.chain_id));
    if (found === null) return missing(response);
    const { controller, nowMs } = found;
    const actor = response.locals.actor as string;
    run(controller, actor, nowMs);
    accounts.audit.write({ actor, address: address(request), action, status: 200, target: controller.chainId });
    response.json(controller.status(nowMs));
  };

  app.get("/api/v1/redundancy", readable, (_request, response) => {
    response.json(redundancy.list());
  });

  app.get("/api/v1/redundancy/:chain_id/events", readable, (request, response) => {
    const found = redundancy.find(String(request.params.chain_id));
    if (found === null) return missing(response);
    // The contract declares no refusal for a bad `after`: what is not a whole number asks for everything that is kept.
    const after = typeof request.query.after === "string" && /^[0-9]{1,15}$/.test(request.query.after) ? Number(request.query.after) : 0;
    response.json({ events: found.controller.events(after) });
  });

  app.post("/api/v1/redundancy/:chain_id/override", operators, small, (request, response) => {
    if (redundancy.find(String(request.params.chain_id)) === null) return missing(response);
    const body = (request.body ?? {}) as Record<string, unknown>;
    const { leg } = body;
    if (Array.isArray(body) || !isLeg(leg) || Object.keys(body).length !== 1) return void response.status(400).json({ error: "rejected" });
    order(request, response, `redundancy override ${leg}`, (chain, by, nowMs) => chain.select(leg, by, nowMs));
  });

  app.post("/api/v1/redundancy/:chain_id/release", operators, (request, response) => {
    order(request, response, "redundancy release", (chain, by, nowMs) => chain.release(by, nowMs));
  });

  app.post("/api/v1/redundancy/:chain_id/unlock", operators, (request, response) => {
    order(request, response, "redundancy unlock", (chain, by, nowMs) => chain.unlock(by, nowMs));
  });
}
