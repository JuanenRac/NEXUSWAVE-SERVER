// NEXUSWAVE-SERVER - who may call an administration route: an account with the role, or the administrator token.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import type { NextFunction, Request, Response } from "express";
import { clientAddress, sameText } from "../access";
import type { FailureLimiter } from "../limiter";
import type { AuditLog } from "./audit";
import type { Sessions } from "./sessions";
import type { Role, User, Users } from "./users";

export const TOKEN_ACTOR = "admin-token";

export const bearer = (authorization: string | undefined): string | null =>
  authorization !== undefined && authorization.startsWith("Bearer ") ? authorization.slice(7) : null;

export const address = (request: Request): string => clientAddress(request);

export interface Accounts {
  /** Null without a data folder: there are no accounts. */
  users: Users | null;
  sessions: Sessions;
  audit: AuditLog;
}

export const noAccounts = (accounts: Accounts): boolean => accounts.users === null || accounts.users.admins() === 0;

/** The account of the bearer session of a request, or null. */
export function signedIn(accounts: Accounts, authorization: string | undefined, use = true): User | null {
  const token = bearer(authorization);
  const name = token === null ? null : accounts.sessions.who(token, use);
  return name === null ? null : (accounts.users?.get(name) ?? null);
}

/**
 * Lets through an account that has one of the roles, or the administrator token. The name of the caller is left in
 * `response.locals.actor` and its role in `response.locals.role` (the token is an admin). With neither a token nor an administrator account the route is closed (503).
 */
export function allow(accounts: Accounts, adminToken: string | null, limiter: FailureLimiter, ...roles: Role[]) {
  return (request: Request, response: Response, next: NextFunction): void => {
    response.set("cache-control", "no-store");
    if (adminToken === null && noAccounts(accounts)) {
      response.status(503).json({ error: "admin_disabled" });
      return;
    }
    const client = address(request);
    const waitMs = limiter.retryAfterMs(client);
    if (waitMs > 0) {
      response.set("retry-after", String(Math.ceil(waitMs / 1000))).status(429).json({ error: "too_many_attempts" });
      return;
    }
    const user = signedIn(accounts, request.headers.authorization);
    if (user !== null) {
      if (!roles.includes(user.role)) {
        accounts.audit.write({ actor: user.name, address: client, action: `refused ${request.method} ${request.path}`, status: 403 });
        response.status(403).json({ error: "forbidden" });
        return;
      }
      response.locals.actor = user.name;
      response.locals.role = user.role;
      next();
      return;
    }
    if (adminToken !== null && sameText(request.headers.authorization ?? "", `Bearer ${adminToken}`)) {
      response.locals.actor = TOKEN_ACTOR;
      response.locals.role = "admin";
      next();
      return;
    }
    limiter.fail(client);
    response.status(401).json({ error: "unauthorized" });
  };
}
