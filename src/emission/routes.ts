// NEXUSWAVE-SERVER - the route of the emission log. It only reads.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import type { Express, RequestHandler } from "express";
import type { Automation } from "../automation/engine";
import type { EmissionLog } from "./log";

export const DEFAULT_LIMIT = 200;

/** A whole number of the query in decimal digits, the fallback when absent, or null when it is not accepted. */
function whole(value: unknown, fallback: number, min: number, max: number): number | null {
  if (value === undefined) return fallback;
  if (typeof value !== "string" || !/^[0-9]{1,15}$/.test(value)) return null;
  const found = Number(value);
  return found >= min && found <= max ? found : null;
}

export function registerEmissionRoutes(app: Express, log: EmissionLog, automation: Automation | null, readable: RequestHandler): void {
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
    response.json({ available: automation !== null, simulated: automation?.simulated === true, entries: log.query(from, to, limit) });
  });
}
