// NEXUSWAVE-SERVER - signing in, the own account, the accounts, the audit log, backup and restore.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import express, { type Express, type Request, type Response } from "express";
import { FailureLimiter } from "../limiter";
import { parseNodes, type NodeRegistry } from "../registry";
import packageInfo from "../../package.json" with { type: "json" };
import { parseSaved, type AutomationBackup } from "../automation/backup";
import { openBackup, sealBackup } from "./crypto";
import { address, allow, bearer, signedIn, type Accounts } from "./guard";
import { recoveryCode } from "./recovery";
import { otpauthUri } from "./totp";
import { isName, isPassword, isRole, parseBackupUsers, type User, type Users } from "./users";

/** Small enough to pass a proxy with the usual limit of 1 MiB. */
export const RESTORE_MAX_BYTES = 900 * 1024;
/** Password checks that may run at once: each takes memory and time on purpose. */
const MAX_HASHING = 4;

/** Settings kept by another module. A backup without them (an older one) leaves what there is. */
export interface BackupPart {
  key: string;
  /** Null when there is nothing kept. */
  read(): unknown;
  /** Null when the value does not follow the rules; nothing is restored then. */
  parse(value: unknown): unknown;
  write(parsed: unknown): Promise<void>;
}

export interface AccountOptions {
  /** Keeps the audio automation in the backup; without it the backup has none. */
  automation?: AutomationBackup;
  /** Other kept settings that go in the backup. */
  parts?: BackupPart[];
  accounts: Accounts;
  adminToken: string | null;
  registry: NodeRegistry;
  onRestore?: () => void;
  limiter?: FailureLimiter;
  now?: () => number;
}

type Handler = (users: Users, request: Request, response: Response) => Promise<void>;

export function registerAccountRoutes(app: Express, options: AccountOptions): void {
  const { accounts, adminToken, registry } = options;
  const limiter = options.limiter ?? new FailureLimiter();
  const now = options.now ?? Date.now;
  const small = express.json({ limit: 4096 });
  let hashing = 0;

  const admin = allow(accounts, adminToken, limiter, "admin");
  const auditors = allow(accounts, adminToken, limiter, "admin", "technician");

  const body = (request: Request): Record<string, unknown> =>
    typeof request.body === "object" && request.body !== null ? (request.body as Record<string, unknown>) : {};
  const refuse = (response: Response, status: number, error: string): void => void response.status(status).json({ error });
  const note = (request: Request, actor: string | null, action: string, status: number, target?: string): void =>
    accounts.audit.write({ actor, address: address(request), action, status, ...(target === undefined ? {} : { target }) });
  const actorOf = (response: Response): string => response.locals.actor as string;

  /** Every account route needs somewhere to keep the accounts. */
  const stored = (work: Handler) => async (request: Request, response: Response): Promise<void> => {
    response.set("cache-control", "no-store");
    if (accounts.users === null) return refuse(response, 503, "no_storage");
    await work(accounts.users, request, response);
  };

  /** Runs a password check when there is room for one. */
  const hashed = async <T>(response: Response, work: () => Promise<T>): Promise<T | undefined> => {
    if (hashing >= MAX_HASHING) {
      response.set("retry-after", "1");
      refuse(response, 429, "too_many_attempts");
      return undefined;
    }
    hashing += 1;
    try {
      return await work();
    } finally {
      hashing -= 1;
    }
  };

  const blocked = (request: Request, response: Response): boolean => {
    const waitMs = limiter.retryAfterMs(address(request));
    if (waitMs === 0) return false;
    response.set("retry-after", String(Math.ceil(waitMs / 1000)));
    refuse(response, 429, "too_many_attempts");
    return true;
  };

  /** The routes of the own account need a session: the administrator token has no account. */
  const own = (work: (users: Users, user: User, request: Request, response: Response) => Promise<void>) =>
    stored(async (users, request, response) => {
      const user = signedIn(accounts, request.headers.authorization);
      if (user === null) return refuse(response, 401, "unauthorized");
      await work(users, user, request, response);
    });

  /** True when the password of the request is the one of the user; a wrong one counts and is answered here. */
  const proven = async (users: Users, user: User, password: unknown, request: Request, response: Response): Promise<boolean> => {
    if (blocked(request, response)) return false;
    const found = await hashed(response, () => users.verify(user.name, typeof password === "string" ? password : ""));
    if (found === undefined) return false;
    if (found === null) {
      limiter.fail(address(request));
      note(request, user.name, "password check", 403);
      refuse(response, 403, "wrong_password");
      return false;
    }
    return true;
  };

  app.post("/api/v1/login", small, stored(async (users, request, response) => {
    if (blocked(request, response)) return;
    const { name, password, code } = body(request);
    if (typeof name !== "string" || typeof password !== "string") return refuse(response, 400, "rejected");
    const user = await hashed(response, () => users.verify(name, password));
    if (user === undefined) return;
    // The name is written only when an account has it: people type passwords in the wrong field.
    const known = users.get(name) === undefined ? null : name;
    if (user === null) {
      limiter.fail(address(request));
      note(request, known, "login", 401);
      return refuse(response, 401, "unauthorized");
    }
    let recovered = false;
    if (user.totp !== null) {
      if (typeof code !== "string" || code === "") return refuse(response, 401, "code_required");
      // A recovery code takes the place of the code of the application, under the same limit of attempts.
      recovered = recoveryCode(code) !== null;
      if (!(recovered ? await users.useRecovery(user, code) : await users.useCode(user, code, now()))) {
        limiter.fail(address(request));
        note(request, known, "login code", 401);
        return refuse(response, 401, "unauthorized");
      }
    }
    note(request, user.name, "login", 200);
    if (recovered) note(request, user.name, "recovery code used", 200);
    response.json({
      token: accounts.sessions.create(user.name), name: user.name, role: user.role, totp: user.totp !== null,
      ...(recovered ? { recovery_codes_left: users.recoveryLeft(user) } : {}),
    });
  }));

  app.post("/api/v1/logout", own(async (_users, user, request, response) => {
    accounts.sessions.end(bearer(request.headers.authorization) as string);
    note(request, user.name, "logout", 200);
    response.json({});
  }));

  app.get("/api/v1/me", own(async (users, user, _request, response) => {
    response.json({ name: user.name, role: user.role, totp: user.totp !== null, recovery_codes_left: users.recoveryLeft(user) });
  }));

  app.post("/api/v1/me/password", small, own(async (users, user, request, response) => {
    const { current, password } = body(request);
    if (!isPassword(password)) return refuse(response, 400, "weak_password");
    if (!(await proven(users, user, current, request, response))) return;
    await users.setPassword(user, password);
    accounts.sessions.endUser(user.name, bearer(request.headers.authorization));
    note(request, user.name, "password change", 200);
    response.json({});
  }));

  app.post("/api/v1/me/2fa", small, own(async (users, user, request, response) => {
    if (user.totp !== null) return refuse(response, 409, "already_on");
    if (!(await proven(users, user, body(request).password, request, response))) return;
    const secret = await users.startTotp(user);
    note(request, user.name, "2fa start", 200);
    response.json({ secret, uri: otpauthUri(user.name, secret) });
  }));

  app.post("/api/v1/me/2fa/confirm", small, own(async (users, user, request, response) => {
    if (blocked(request, response)) return;
    const { code } = body(request);
    const codes = typeof code === "string" ? await users.confirmTotp(user, code, now()) : null;
    if (codes === null) {
      limiter.fail(address(request));
      return refuse(response, 400, "wrong_code");
    }
    accounts.sessions.endUser(user.name, bearer(request.headers.authorization));
    note(request, user.name, "2fa on", 200);
    response.json({ recovery_codes: codes });
  }));

  app.post("/api/v1/me/2fa/recovery", small, own(async (users, user, request, response) => {
    if (user.totp === null) return refuse(response, 409, "not_on");
    if (!(await proven(users, user, body(request).password, request, response))) return;
    const codes = await users.renewRecovery(user);
    note(request, user.name, "recovery codes renewed", 200);
    response.json({ recovery_codes: codes });
  }));

  app.post("/api/v1/me/2fa/disable", small, own(async (users, user, request, response) => {
    if (!(await proven(users, user, body(request).password, request, response))) return;
    await users.stopTotp(user);
    note(request, user.name, "2fa off", 200);
    response.json({});
  }));

  app.get("/api/v1/users", admin, stored(async (users, _request, response) => {
    response.json({ users: users.list() });
  }));

  app.post("/api/v1/users", admin, small, stored(async (users, request, response) => {
    const { name, password, role } = body(request);
    if (!isName(name) || !isRole(role)) return refuse(response, 400, "rejected");
    if (!isPassword(password)) return refuse(response, 400, "weak_password");
    // The first account has to be able to make the others.
    if (users.admins() === 0 && role !== "admin") return refuse(response, 409, "last_admin");
    const added = await hashed(response, () => users.add(name, password, role));
    if (added === undefined) return;
    if (!added) return refuse(response, 409, "exists");
    note(request, actorOf(response), `user add ${role}`, 201, name);
    response.status(201).json({});
  }));

  app.patch("/api/v1/users/:name", admin, small, stored(async (users, request, response) => {
    const user = users.get(String(request.params.name));
    if (user === undefined) return refuse(response, 404, "not_found");
    const { role, password, reset_2fa: reset } = body(request);
    if (role !== undefined && !isRole(role)) return refuse(response, 400, "rejected");
    if (password !== undefined && !isPassword(password)) return refuse(response, 400, "weak_password");
    if (role !== undefined && role !== "admin" && user.role === "admin" && users.admins() === 1) return refuse(response, 409, "last_admin");
    if (role !== undefined && role !== user.role) {
      await users.setRole(user, role);
      note(request, actorOf(response), `user role ${role}`, 200, user.name);
    }
    if (password !== undefined) {
      await users.setPassword(user, password);
      note(request, actorOf(response), "user password reset", 200, user.name);
    }
    if (reset === true) {
      await users.stopTotp(user);
      note(request, actorOf(response), "user 2fa reset", 200, user.name);
    }
    const self = actorOf(response) === user.name;
    accounts.sessions.endUser(user.name, self ? bearer(request.headers.authorization) : null);
    response.json({});
  }));

  app.delete("/api/v1/users/:name", admin, stored(async (users, request, response) => {
    const user = users.get(String(request.params.name));
    if (user === undefined) return refuse(response, 404, "not_found");
    if (user.role === "admin" && users.admins() === 1) return refuse(response, 409, "last_admin");
    await users.remove(user);
    accounts.sessions.endUser(user.name);
    note(request, actorOf(response), "user remove", 200, user.name);
    response.json({});
  }));

  app.get("/api/v1/audit", auditors, async (request, response) => {
    const wanted = Number(request.query.limit ?? 100);
    const limit = Number.isInteger(wanted) && wanted >= 1 && wanted <= 1000 ? wanted : 100;
    response.json({ persistent: accounts.audit.persistent, entries: await accounts.audit.read(limit) });
  });

  app.post("/api/v1/backup", admin, small, stored(async (users, request, response) => {
    const { passphrase } = body(request);
    if (!isPassword(passphrase)) return refuse(response, 400, "weak_password");
    const automation = (await options.automation?.read()) ?? null;
    const kept = (options.parts ?? []).flatMap((part) => {
      const value = part.read();
      return value === null ? [] : [[part.key, value] as const];
    });
    const content = { users: users.export(), nodes: registry.snapshot(), ...(automation === null ? {} : { automation }), ...Object.fromEntries(kept) };
    const file = await hashed(response, () => sealBackup(passphrase, content, packageInfo.version, new Date(now())));
    if (file === undefined) return;
    note(request, actorOf(response), "backup", 200);
    response.json(file);
  }));

  app.post("/api/v1/restore", admin, express.json({ limit: RESTORE_MAX_BYTES }), stored(async (users, request, response) => {
    const { passphrase, backup, confirm } = body(request);
    if (confirm !== "restore") return refuse(response, 400, "not_confirmed");
    if (typeof passphrase !== "string") return refuse(response, 400, "bad_backup");
    const content = await hashed(response, () => openBackup(passphrase, backup));
    if (content === undefined) return;
    const data = (content ?? {}) as { users?: unknown; nodes?: unknown; automation?: unknown };
    const restored = parseBackupUsers(data.users);
    const nodes = parseNodes(data.nodes);
    // A backup without automation data (an older one) leaves what there is.
    const automation = data.automation === undefined ? undefined : parseSaved(data.automation);
    const given = data as Record<string, unknown>;
    const parts = (options.parts ?? []).filter((part) => given[part.key] !== undefined).map((part) => ({ part, parsed: part.parse(given[part.key]) }));
    // Everything is checked before anything is changed.
    if (restored === null || nodes === null || automation === null || parts.some(({ parsed }) => parsed === null)) {
      note(request, actorOf(response), "restore", 400);
      return refuse(response, 400, "bad_backup");
    }
    if (restored.length > 0 ? !restored.some((user) => user.role === "admin") : adminToken === null) return refuse(response, 409, "last_admin");
    const actor = actorOf(response);
    await users.replace(restored);
    registry.replace(nodes);
    if (automation !== undefined) await options.automation?.write(automation);
    for (const { part, parsed } of parts) await part.write(parsed);
    accounts.sessions.endAll();
    options.onRestore?.();
    note(request, actor, "restore", 200);
    response.json({ users: restored.length, nodes: nodes.length });
  }));
}
