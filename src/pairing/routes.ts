// NEXUSWAVE-SERVER - routes of the pairing by QR and of the discovery switches.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import express, { type Express } from "express";
import { address, allow, type Accounts } from "../accounts/guard";
import { FailureLimiter, RequestLimiter } from "../limiter";
import { cleanOrigin, parseSwitches, type PairingControl } from "./control";

/** Reads of a code each address may try in a minute. */
export const PAIRING_TRIES_PER_MINUTE = 10;

export interface PairingRouteOptions {
  pairing: PairingControl;
  accounts: Accounts;
  adminToken: string | null;
  limiter?: FailureLimiter;
  now?: () => number;
}

export function registerPairingRoutes(app: Express, options: PairingRouteOptions): void {
  const { pairing, accounts, adminToken, now = Date.now } = options;
  const limiter = options.limiter ?? new FailureLimiter();
  const admin = allow(accounts, adminToken, limiter, "admin");
  const looks = allow(accounts, adminToken, limiter, "admin", "technician");
  const tries = new RequestLimiter(PAIRING_TRIES_PER_MINUTE);
  const small = express.json({ limit: 4096 });

  app.get("/api/v1/pairing-settings", looks, async (_request, response) => {
    response.json(await pairing.settings());
  });
  app.put("/api/v1/pairing-settings", admin, small, async (request, response) => {
    const switches = parseSwitches(request.body);
    if (switches === null) {
      response.status(400).json({ error: "rejected" });
      return;
    }
    await pairing.change(switches);
    const action = `pairing settings ${Object.entries(switches).map(([key, on]) => `${key}=${on ? "on" : "off"}`).join(" ")}`;
    accounts.audit.write({ actor: response.locals.actor as string, address: address(request), action, status: 200 });
    response.json(await pairing.settings());
  });

  app.post("/api/v1/pairing/code", admin, small, async (request, response) => {
    // While the switch is off the route does not exist.
    if (!pairing.state.pairing) {
      response.status(404).json({ error: "not_found" });
      return;
    }
    const body = (typeof request.body === "object" && request.body !== null ? request.body : {}) as Record<string, unknown>;
    const origin = cleanOrigin(body.origin ?? `https://${request.headers.host ?? ""}`);
    if (Array.isArray(body) || Object.keys(body).some((key) => key !== "origin") || origin === null) {
      response.status(400).json({ error: "rejected" });
      return;
    }
    const made = await pairing.make(origin, now());
    if (made === null) {
      response.status(404).json({ error: "not_found" });
      return;
    }
    accounts.audit.write({ actor: response.locals.actor as string, address: address(request), action: "pairing code made", status: 200 });
    response.json({
      code: made.code,
      expires_at_ms: made.expiresAtMs,
      origin: made.origin,
      cert_fingerprint: made.certFingerprint,
    });
  });

  // No session: the phone has none yet. Nothing secret is in the code or in the answer and it opens no session.
  app.get("/api/v1/pairing/:code", (request, response) => {
    response.set("cache-control", "no-store");
    const client = address(request);
    const waitMs = tries.take(client);
    if (waitMs > 0) {
      response.set("retry-after", String(Math.ceil(waitMs / 1000))).status(429).json({ error: "too_many_attempts" });
      return;
    }
    const facts = pairing.take(String(request.params.code), now());
    if (facts === null) {
      response.status(404).json({ error: "not_found" });
      return;
    }
    accounts.audit.write({ actor: "phone", address: client, action: "pairing code used", status: 200 });
    response.json({ origin: facts.origin, cert_fingerprint: facts.certFingerprint });
  });
}
