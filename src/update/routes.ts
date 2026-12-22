// NEXUSWAVE-SERVER - the update routes. Administrator only, off until switched on; nothing here installs anything by itself.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import express, { type Express, type NextFunction, type Request, type Response } from "express";
import { sameText } from "../access";
import { FailureLimiter } from "../limiter";
import type { Reply, UpdateBackend } from "../maintenance/engine";
import { SIGNATURE_HEADER } from "../maintenance/service";

export const APPLY_MIN_INTERVAL_MS = 5 * 60_000;

export interface UpdateOptions {
  /** The token of the administrator; null: there is no administrator and every update route is closed. */
  adminToken: string | null;
  /** Null: updating is switched off. */
  backend: UpdateBackend | null;
  limiter?: FailureLimiter;
  now?: () => number;
}

export function registerUpdateRoutes(app: Express, options: UpdateOptions = { adminToken: null, backend: null }): void {
  const { adminToken, backend } = options;
  const limiter = options.limiter ?? new FailureLimiter();
  const now = options.now ?? Date.now;
  let lastApply = -APPLY_MIN_INTERVAL_MS;

  const admin = (request: Request, response: Response, next: NextFunction): void => {
    response.set("cache-control", "no-store");
    if (adminToken === null) {
      response.status(503).json({ error: "admin_disabled" });
      return;
    }
    const client = request.socket.remoteAddress ?? "";
    const waitMs = limiter.retryAfterMs(client);
    if (waitMs > 0) {
      response.set("retry-after", String(Math.ceil(waitMs / 1000))).status(429).json({ error: "too_many_attempts" });
      return;
    }
    if (!sameText(request.headers.authorization ?? "", `Bearer ${adminToken}`)) {
      limiter.fail(client);
      response.status(401).json({ error: "unauthorized" });
      return;
    }
    next();
  };
  const send = (response: Response, reply: Reply) => response.status(reply.status).json(reply.body);
  const body = (request: Request): Record<string, unknown> =>
    typeof request.body === "object" && request.body !== null ? (request.body as Record<string, unknown>) : {};
  const audit = (request: Request, what: string, status: number): void =>
    console.log(`update: ${what} from ${request.socket.remoteAddress ?? "?"}: ${status}`);
  const small = express.json({ limit: 4096 });

  /** Runs one action on the backend, or says that updating is off; every one is written down. */
  const action = (what: string, work: (backend: UpdateBackend, request: Request) => Promise<Reply>) =>
    async (request: Request, response: Response): Promise<void> => {
      const reply = backend === null ? { status: 403, body: { error: "update_off" } } : await work(backend, request);
      audit(request, what, reply.status);
      send(response, reply);
    };

  app.get("/api/v1/update", admin, async (_request, response) => {
    if (backend === null) {
      response.json({ enabled: false });
      return;
    }
    const reply = await backend.status();
    send(response, reply.status === 200 ? { status: 200, body: { enabled: true, ...(reply.body as object) } } : reply);
  });
  app.post("/api/v1/update/check", admin, small, action("check", (target, request) => target.check(body(request).component)));
  app.post("/api/v1/update/package", admin, action("package", (target, request) => {
    const signature = Buffer.from(String(request.headers[SIGNATURE_HEADER] ?? "").slice(0, 4096), "base64").toString("utf8");
    return target.upload(request.query.component, signature, request);
  }));
  app.post("/api/v1/update/apply", admin, small, action("apply", async (target, request) => {
    const wait = lastApply + APPLY_MIN_INTERVAL_MS - now();
    if (wait > 0) return { status: 429, body: { error: "too_soon" } };
    const reply = await target.apply(body(request).plan, body(request).confirm);
    if (reply.status === 202) lastApply = now();
    return reply;
  }));
  app.post("/api/v1/update/rollback", admin, small, action("rollback", (target, request) => target.rollback(body(request).component, body(request).confirm)));
}
