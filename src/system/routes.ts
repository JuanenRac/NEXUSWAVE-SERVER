// NEXUSWAVE-SERVER - health, logs, the diagnostics file and the restart of the service.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import express, { type Express, type Request, type Response } from "express";
import { address, allow, type Accounts } from "../accounts/guard";
import { FailureLimiter } from "../limiter";
import type { NodeRegistry } from "../registry";
import { systemInfo } from "./info";
import type { Logbook } from "./logbook";

export interface Health {
  storage: "on" | "off";
  mqtt: "connected" | "disconnected" | "off";
  updates: "off" | "helper" | "simulate";
  restart: boolean;
}

export interface SystemOptions {
  dataDir: string | null;
  logbook: Logbook;
  health: () => Health;
  /** Settings that hold no secret: switches, limits and whether each token is set. */
  settings: Record<string, string | number | boolean | null>;
  /** Null: restarting is switched off. */
  restart: (() => void) | null;
}

const IPV4 = /\b(?:\d{1,3}\.){3}\d{1,3}\b/g;
const IPV6 = /(?<![\w:])(?:[0-9a-f]{0,4}:){3,7}[0-9a-f]{0,4}(?![\w:])/gi;

export function registerSystemRoutes(
  app: Express,
  options: SystemOptions,
  accounts: Accounts,
  adminToken: string | null,
  registry: NodeRegistry,
  limiter: FailureLimiter = new FailureLimiter(),
): void {
  const admin = allow(accounts, adminToken, limiter, "admin");
  const looks = allow(accounts, adminToken, limiter, "admin", "technician");
  const { logbook } = options;
  let restarting = false;

  const note = (request: Request, response: Response, action: string, status: number): void =>
    accounts.audit.write({ actor: response.locals.actor as string, address: address(request), action, status });

  const summary = async () => ({ system: await systemInfo(options.dataDir), health: options.health() });

  app.get("/api/v1/system", looks, async (_request, response) => {
    response.json(await summary());
  });

  app.get("/api/v1/system/logs", looks, (request, response) => {
    const wanted = Number(request.query.limit ?? 200);
    const limit = Number.isInteger(wanted) && wanted >= 1 && wanted <= 1000 ? wanted : 200;
    response.json({ lines: logbook.read(limit) });
  });

  // A file to hand to whoever helps: no tokens, passwords, account names or network addresses.
  app.get("/api/v1/system/diagnostics", looks, async (request, response) => {
    const audit = (await accounts.audit.read(200)).map(({ at, action, status }) => ({ at, action, status }));
    // The audit lines of the console name the account and the address; the list above says the same without them.
    const lines = logbook
      .read()
      .filter((line) => !line.text.startsWith("audit: "))
      .map((line) => ({ ...line, text: line.text.replace(IPV4, "[address]").replace(IPV6, "[address]") }));
    note(request, response, "diagnostics", 200);
    response.set("content-disposition", 'attachment; filename="nexuswave-diagnostics.json"');
    response.json({
      generated_at: new Date().toISOString(),
      ...(await summary()),
      settings: options.settings,
      nodes: registry.list(Date.now()),
      audit,
      logs: lines,
    });
  });

  app.post("/api/v1/system/restart", admin, express.json({ limit: 4096 }), (request, response) => {
    const refuse = (status: number, error: string): void => {
      note(request, response, "restart", status);
      response.status(status).json({ error });
    };
    const restart = options.restart;
    if (restart === null) return refuse(403, "restart_off");
    if ((request.body as { confirm?: unknown } | undefined)?.confirm !== "restart") return refuse(400, "not_confirmed");
    if (restarting) return refuse(429, "too_soon");
    restarting = true;
    note(request, response, "restart", 202);
    // The answer goes out before the server stops.
    response.on("finish", restart);
    response.status(202).json({ restarting: true });
  });
}
