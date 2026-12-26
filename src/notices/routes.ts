// NEXUSWAVE-SERVER - routes of the notice channels and of the reports that are sent by them.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import express, { type Express, type RequestHandler } from "express";
import { address, allow, type Accounts } from "../accounts/guard";
import { FailureLimiter, RequestLimiter } from "../limiter";
import { CHANNEL_NAMES, type ChannelName, type NoticeChannels } from "./channels";
import type { Notice, NoticeFile } from "./smtp";

/** Reports and tests that may be sent in one hour: nobody can flood the recipients with them. */
export const NOTICES_PER_HOUR = 30;
export const MAX_NOTICE_FILES = 6;
export const MAX_NOTICE_BYTES = 1024 * 1024;
const FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,80}\.(pdf|csv|json)$/;
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

/** The report of a body, or null when it is not one. */
export function parseNotice(value: unknown): Notice | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const { subject, text, files = [], ...rest } = value as Record<string, unknown>;
  if (Object.keys(rest).length > 0) return null;
  if (typeof subject !== "string" || subject.length === 0 || subject.length > 150 || /[\x00-\x1f\x7f]/.test(subject)) return null;
  if (typeof text !== "string" || text.length > 4000 || !Array.isArray(files) || files.length > MAX_NOTICE_FILES) return null;
  const taken: NoticeFile[] = [];
  for (const file of files) {
    const { name, data, ...more } = (file ?? {}) as Record<string, unknown>;
    if (Object.keys(more).length > 0 || typeof name !== "string" || !FILE_NAME.test(name) || typeof data !== "string" || !BASE64.test(data)) return null;
    taken.push({ name, data: Buffer.from(data, "base64") });
  }
  return { subject, text, files: taken };
}

export interface NoticeRouteOptions {
  channels: NoticeChannels;
  accounts: Accounts;
  adminToken: string | null;
  /** The check of the ingest token: who sends messages may send reports. */
  ingest: RequestHandler;
  limiter?: FailureLimiter;
}

export function registerNoticeRoutes(app: Express, options: NoticeRouteOptions): void {
  const { channels, accounts, adminToken, ingest } = options;
  const admin = allow(accounts, adminToken, options.limiter ?? new FailureLimiter(), "admin");
  const sends = new RequestLimiter(NOTICES_PER_HOUR, 3_600_000);
  const small = express.json({ limit: 8192 });
  const note = (request: express.Request, actor: string, action: string): void =>
    accounts.audit.write({ actor, address: address(request), action, status: 200 });

  app.get("/api/v1/notices", admin, (_request, response) => {
    response.json(channels.view());
  });
  app.put("/api/v1/notices", admin, small, async (request, response) => {
    if (!(await channels.change(request.body))) {
      response.status(400).json({ error: "rejected" });
      return;
    }
    // Only which channel changed: never a value.
    note(request, response.locals.actor as string, `notice channels ${Object.keys(request.body as object).join(" ")}`);
    response.json(channels.view());
  });
  app.post("/api/v1/notices/test", admin, small, async (request, response) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    const channel = body.channel;
    if (Object.keys(body).length !== 1 || !(CHANNEL_NAMES as readonly unknown[]).includes(channel)) {
      response.status(400).json({ error: "rejected" });
      return;
    }
    if (sends.take("all") > 0) {
      response.status(429).json({ error: "too_many_attempts" });
      return;
    }
    note(request, response.locals.actor as string, `notice test ${channel as string}`);
    response.json({ result: await channels.test(channel as ChannelName) });
  });
  app.post("/api/v1/notices/report", ingest, express.json({ limit: MAX_NOTICE_BYTES }), async (request, response) => {
    const notice = parseNotice(request.body);
    if (notice === null) {
      response.status(400).json({ error: "rejected" });
      return;
    }
    if (sends.take("all") > 0) {
      response.status(429).json({ error: "too_many_attempts" });
      return;
    }
    response.json(await channels.deliver(notice));
  });
}
