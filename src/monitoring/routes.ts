// NEXUSWAVE-SERVER - routes of the alarms and of the orders to nodes.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import express, { type Express, type Request, type RequestHandler, type Response } from "express";
import { address, allow, type Accounts } from "../accounts/guard";
import { FailureLimiter } from "../limiter";
import type { AlarmStore } from "./alarms";
import { COMMAND_NAMES, DEFAULT_TIMEOUT_MS, MAX_TIMEOUT_MS, MIN_TIMEOUT_MS, RDS_APPLY, RF_ON, TECHNICIAN_ONLY, type CommandCenter, type CommandName } from "./commands";
import { isRdsText } from "../rds/rds";

export interface MonitoringOptions {
  alarms: AlarmStore;
  commands: CommandCenter;
  accounts: Accounts;
  adminToken: string | null;
  readable: RequestHandler;
  limiter?: FailureLimiter;
  now?: () => number;
}

const NODE_ID = /^[a-z0-9][a-z0-9-]{0,62}$/;
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const onlyKeys = (value: Record<string, unknown>, keys: string[]): boolean => Object.keys(value).every((key) => keys.includes(key));

export function registerMonitoringRoutes(app: Express, options: MonitoringOptions): void {
  const { alarms, commands, accounts, adminToken, readable } = options;
  const now = options.now ?? Date.now;
  const operators = allow(accounts, adminToken, options.limiter ?? new FailureLimiter(), "admin", "technician", "operator");
  const small = express.json({ limit: 4096 });
  // The settings are at most 8192 bytes; escaping them in JSON can double that.
  const settingsBody = express.json({ limit: 32 * 1024 });
  const body = (request: Request): Record<string, unknown> => (isObject(request.body) ? request.body : {});
  const refuse = (response: Response, status: number, error: string): void => void response.status(status).json({ error });
  const note = (request: Request, response: Response, action: string, status: number, target: string): void =>
    accounts.audit.write({ actor: response.locals.actor as string, address: address(request), action, status, target });

  app.get("/api/v1/alarms", readable, (_request, response) => {
    response.json(alarms.list());
  });

  app.post("/api/v1/alarms/acknowledge", operators, small, (request, response) => {
    const { node_id, code, ...rest } = body(request);
    if (typeof node_id !== "string" || typeof code !== "string" || Object.keys(rest).length > 0) return refuse(response, 400, "rejected");
    const state = alarms.acknowledge(node_id, code, response.locals.actor as string, now());
    if (state === null) return refuse(response, 404, "not_found");
    note(request, response, "acknowledge alarm", 200, `${node_id} ${code}`);
    response.json(state);
  });

  app.post("/api/v1/nodes/:node_id/commands", operators, small, (request, response) => {
    const nodeId = String(request.params.node_id);
    const input = body(request);
    const { name, arguments: args, confirm, timeout_ms: timeout = DEFAULT_TIMEOUT_MS } = input;
    if (
      !NODE_ID.test(nodeId) ||
      !onlyKeys(input, ["name", "arguments", "confirm", "timeout_ms"]) ||
      !(COMMAND_NAMES as readonly unknown[]).includes(name) ||
      (args !== undefined && !isObject(args)) ||
      (confirm !== undefined && typeof confirm !== "boolean") ||
      typeof timeout !== "number" || !Number.isInteger(timeout) || timeout < MIN_TIMEOUT_MS || timeout > MAX_TIMEOUT_MS
    ) {
      return refuse(response, 400, "rejected");
    }
    const order = name as CommandName;
    if (TECHNICIAN_ONLY.includes(order) && response.locals.role === "operator") {
      note(request, response, `refused command ${order}`, 403, nodeId);
      return refuse(response, 403, "forbidden");
    }
    // RF is never switched on by a request that does not say so.
    if (RF_ON.includes(order) && confirm !== true) return refuse(response, 409, "not_confirmed");
    const sent = commands.send(nodeId, order, args as Record<string, unknown> | undefined, timeout, response.locals.actor as string, now());
    if (sent === "no_broker") return refuse(response, 503, "no_broker");
    if (sent === "busy") return refuse(response, 409, "busy");
    note(request, response, `command ${order}`, 202, nodeId);
    response.status(202).json(sent);
  });

  app.post("/api/v1/nodes/:node_id/rds", operators, settingsBody, (request, response) => {
    const nodeId = String(request.params.node_id);
    const input = body(request);
    const { settings, timeout_ms: timeout = DEFAULT_TIMEOUT_MS } = input;
    if (
      !NODE_ID.test(nodeId) ||
      !onlyKeys(input, ["settings", "timeout_ms"]) ||
      !isRdsText(settings) ||
      typeof timeout !== "number" || !Number.isInteger(timeout) || timeout < MIN_TIMEOUT_MS || timeout > MAX_TIMEOUT_MS
    ) {
      return refuse(response, 400, "rejected");
    }
    const sent = commands.send(nodeId, RDS_APPLY, { settings }, timeout, response.locals.actor as string, now());
    if (sent === "no_broker") return refuse(response, 503, "no_broker");
    if (sent === "busy") return refuse(response, 409, "busy");
    note(request, response, `command ${RDS_APPLY}`, 202, nodeId);
    response.status(202).json(sent);
  });

  app.get("/api/v1/commands", operators, (_request, response) => {
    response.json({ commands: commands.list(now()) });
  });
}
