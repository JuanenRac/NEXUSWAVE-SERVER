// NEXUSWAVE-SERVER - the update routes. Administrator (a technician may also look and check), off until switched on; nothing here installs anything by itself.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import express, { type Express, type Request, type Response } from "express";
import { AuditLog } from "../accounts/audit";
import { address, allow, type Accounts } from "../accounts/guard";
import { Sessions } from "../accounts/sessions";
import { FailureLimiter } from "../limiter";
import type { Reply, UpdateBackend } from "../maintenance/engine";
import { SIGNATURE_HEADER } from "../maintenance/service";
import type { SystemBackend } from "../maintenance/system";
import type { NodeFirmware } from "../nodeFirmware/service";

export const APPLY_MIN_INTERVAL_MS = 5 * 60_000;

export interface UpdateOptions {
  /** The token of the administrator; null: there is no administrator and every update route is closed. */
  adminToken: string | null;
  /** Null: updating is switched off. */
  backend: UpdateBackend | null;
  /** The packages of the operating system; null or absent: not offered. */
  system?: SystemBackend | null;
  /** New firmware for the nodes; null or absent: switched off. */
  nodeFirmware?: NodeFirmware | null;
  limiter?: FailureLimiter;
  now?: () => number;
  accounts?: Accounts;
}

export function registerUpdateRoutes(app: Express, options: UpdateOptions = { adminToken: null, backend: null }): void {
  const { adminToken, backend } = options;
  const limiter = options.limiter ?? new FailureLimiter();
  const now = options.now ?? Date.now;
  let lastApply = -APPLY_MIN_INTERVAL_MS;

  const accounts = options.accounts ?? { users: null, sessions: new Sessions(), audit: new AuditLog() };
  const admin = allow(accounts, adminToken, limiter, "admin");
  const looks = allow(accounts, adminToken, limiter, "admin", "technician");
  const send = (response: Response, reply: Reply) => response.status(reply.status).json(reply.body);
  const body = (request: Request): Record<string, unknown> =>
    typeof request.body === "object" && request.body !== null ? (request.body as Record<string, unknown>) : {};
  const small = express.json({ limit: 4096 });

  /** Runs one action on the backend, or says that updating is off; every one is written down. */
  const action = (what: string, work: (backend: UpdateBackend, request: Request) => Promise<Reply>) =>
    async (request: Request, response: Response): Promise<void> => {
      const reply = backend === null ? { status: 403, body: { error: "update_off" } } : await work(backend, request);
      const actor = response.locals.actor as string;
      accounts.audit.write({ actor, address: address(request), action: `update ${what}`, status: reply.status });
      send(response, reply);
    };

  app.get("/api/v1/update", looks, async (_request, response) => {
    if (backend === null) {
      response.json({ enabled: false });
      return;
    }
    const reply = await backend.status();
    send(response, reply.status === 200 ? { status: 200, body: { enabled: true, ...(reply.body as object) } } : reply);
  });
  app.post("/api/v1/update/check", looks, small, action("check", (target, request) => target.check(body(request).component)));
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

  // The packages of Debian go through the same helper, which has its own switch for them.
  const system = backend === null ? null : (options.system ?? null);
  const packages = (what: string, work: (system: SystemBackend, request: Request) => Promise<Reply>) =>
    action(`system ${what}`, async (_backend, request) =>
      system === null ? { status: 403, body: { error: "system_off" } } : work(system, request));
  app.get("/api/v1/update/system", looks, async (_request, response) => {
    send(response, system === null ? { status: 200, body: { enabled: false } } : await system.systemStatus());
  });
  app.post("/api/v1/update/system/check", looks, small, packages("check", (target) => target.systemCheck()));
  app.post("/api/v1/update/system/upgrade", admin, small, packages("upgrade", (target, request) => target.systemUpgrade(body(request).digest, body(request).confirm)));
}
