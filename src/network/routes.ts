// NEXUSWAVE-SERVER - routes of the network readings and of the switch of the path warning.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import express, { type Express, type RequestHandler } from "express";
import { address, allow, type Accounts } from "../accounts/guard";
import { FailureLimiter } from "../limiter";
import { parseNetworkSettings, type NetworkPaths } from "./paths";

export interface NetworkRouteOptions {
  network: NetworkPaths;
  accounts: Accounts;
  adminToken: string | null;
  readable: RequestHandler;
  limiter?: FailureLimiter;
  now?: () => number;
}

export function registerNetworkRoutes(app: Express, options: NetworkRouteOptions): void {
  const { network, accounts, adminToken, readable, now = Date.now } = options;
  const editors = allow(accounts, adminToken, options.limiter ?? new FailureLimiter(), "admin", "technician");
  const answer = () => ({ ...network.state, nodes: network.list(now()) });

  app.get("/api/v1/network", readable, (_request, response) => {
    response.json(answer());
  });
  app.put("/api/v1/network", editors, express.json({ limit: 4096 }), async (request, response) => {
    const settings = parseNetworkSettings(request.body);
    if (settings === null) {
      response.status(400).json({ error: "rejected" });
      return;
    }
    await network.change(settings, now());
    const action = `network path warning ${settings.path_alarm ? "on" : "off"}`;
    accounts.audit.write({ actor: response.locals.actor as string, address: address(request), action, status: 200 });
    response.json(answer());
  });
}
