// NEXUSWAVE-SERVER - routes of the alarms and of the orders to nodes.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import express, { type Express, type Request, type RequestHandler, type Response } from "express";
import { address, allow, type Accounts } from "../accounts/guard";
import { FailureLimiter } from "../limiter";
import type { AlarmStore } from "./alarms";
import { parseAlarmSettings, type AlarmSettingsStore } from "./settings";
import { COMMAND_NAMES, DEFAULT_TIMEOUT_MS, MAX_TIMEOUT_MS, MIN_TIMEOUT_MS, RDS_APPLY, RF_ON, TECHNICIAN_ONLY, type CommandCenter, type CommandName } from "./commands";
import { isRdsText } from "../rds/rds";
import type { RdsAlerts } from "../rds/alerts";

export interface MonitoringOptions {
  alarms: AlarmStore;
  commands: CommandCenter;
  alerts: RdsAlerts;
  settings: AlarmSettingsStore;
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
  const { alarms, commands, alerts, settings, accounts, adminToken, readable } = options;
  const now = options.now ?? Date.now;
  const limiter = options.limiter ?? new FailureLimiter();
  const operators = allow(accounts, adminToken, limiter, "admin", "technician", "operator");
  const admins = allow(accounts, adminToken, limiter, "admin", "technician");
  const small = express.json({ limit: 4096 });
  // The settings are at most 8192 bytes; escaping them in JSON can double that.
  const settingsBody = express.json({ limit: 32 * 1024 });
  const body = (request: Request): Record<string, unknown> => (isObject(request.body) ? request.body : {});
  const refuse = (response: Response, status: number, error: string): void => void response.status(status).json({ error });
  const note = (request: Request, response: Response, action: string, status: number, target: string): void =>
    accounts.audit.write({ actor: response.locals.actor as string, address: address(request), action, status, target });

  app.get("/api/v1/alarms", readable, (request, response) => {
    const { active, history } = alarms.list();
    response.json({ active: active.map((alarm) => settings.shown(alarm, request.query.lang)), history: history.map((entry) => settings.past(entry, request.query.lang)) });
  });

  app.get("/api/v1/alarm-settings", readable, (_request, response) => {
    response.json(settings.state);
  });

  app.put("/api/v1/alarm-settings", admins, small, async (request, response) => {
    const next = parseAlarmSettings(request.body);
    if (next === null) return refuse(response, 400, "rejected");
    await settings.change(next);
    note(request, response, `alarm message language ${next.message_language ?? "as sent"}`, 200, "alarm-settings");
    response.json(settings.state);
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

  app.post("/api/v1/nodes/:node_id/rds", operators, settingsBody, async (request, response) => {
    const nodeId = String(request.params.node_id);
    const input = body(request);
    const { settings, confirm, timeout_ms: timeout = DEFAULT_TIMEOUT_MS } = input;
    if (
      !NODE_ID.test(nodeId) ||
      !onlyKeys(input, ["settings", "confirm", "timeout_ms"]) ||
      !isRdsText(settings) ||
      (confirm !== undefined && typeof confirm !== "boolean") ||
      typeof timeout !== "number" || !Number.isInteger(timeout) || timeout < MIN_TIMEOUT_MS || timeout > MAX_TIMEOUT_MS
    ) {
      return refuse(response, 400, "rejected");
    }
    const actor = response.locals.actor as string;
    const keys = alerts.check(nodeId, settings, response.locals.role as string, confirm === true);
    if ("status" in keys) {
      note(request, response, `refused command ${RDS_APPLY} (${keys.error})`, keys.status, nodeId);
      return refuse(response, keys.status, keys.error);
    }
    const sent = commands.send(nodeId, RDS_APPLY, { settings }, timeout, actor, now());
    if (sent === "no_broker") return refuse(response, 503, "no_broker");
    if (sent === "busy") return refuse(response, 409, "busy");
    await alerts.sent(nodeId, settings, keys, sent, actor, now());
    const warning = keys.alarm === "test" || keys.alarm === "alarm" ? `, ews ${keys.alarm}` : "";
    note(request, response, `command ${RDS_APPLY}${warning}`, 202, nodeId);
    response.status(202).json(sent);
  });

  app.get("/api/v1/commands", operators, (_request, response) => {
    response.json({ commands: commands.list(now()) });
  });
}
