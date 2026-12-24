// NEXUSWAVE-SERVER - routes of the live texts of the RDS of a node.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import express, { type Express, type Request, type RequestHandler, type Response } from "express";
import { address, allow, type Accounts } from "../accounts/guard";
import { FailureLimiter } from "../limiter";
import { SourceError } from "./fetch";
import type { RdsLive } from "./live";
import { emptyProgramme, parseProgramme, parseSource } from "./model";

export interface RdsRouteOptions {
  live: RdsLive;
  accounts: Accounts;
  adminToken: string | null;
  limiter?: FailureLimiter;
  now?: () => number;
}

const NODE_ID = /^[a-z0-9][a-z0-9-]{0,62}$/;
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

export function registerRdsRoutes(app: Express, options: RdsRouteOptions): void {
  const { live, accounts, adminToken, now = Date.now } = options;
  const limiter = options.limiter ?? new FailureLimiter();
  // The addresses of the sources are part of the programme: an observer does not read them.
  const operators: RequestHandler = allow(accounts, adminToken, limiter, "admin", "technician", "operator");
  const editors: RequestHandler = allow(accounts, adminToken, limiter, "admin", "technician");
  const json = express.json({ limit: 64 * 1024 });
  const refuse = (response: Response, status: number, error: string): void => void response.status(status).json({ error });
  const note = (request: Request, response: Response, action: string, target: string): void =>
    accounts.audit.write({ actor: response.locals.actor as string, address: address(request), action, status: 200, target });

  app.get("/api/v1/nodes/:node_id/rds-live", operators, (request, response) => {
    const nodeId = String(request.params.node_id);
    if (!NODE_ID.test(nodeId)) return refuse(response, 404, "not_found");
    response.json(live.status(nodeId, now()));
  });

  app.put("/api/v1/nodes/:node_id/rds-live", editors, json, async (request, response) => {
    const nodeId = String(request.params.node_id);
    const programme = parseProgramme(request.body);
    if (!NODE_ID.test(nodeId) || programme === null) return refuse(response, 400, "rejected");
    if (!(await live.set(nodeId, programme, now()))) return refuse(response, 409, "full");
    note(request, response, `rds live texts ${programme.enabled ? "on" : "off"}`, nodeId);
    response.json(live.status(nodeId, now()));
  });

  app.post("/api/v1/nodes/:node_id/rds-live/sources/:source_id/value", operators, json, (request, response) => {
    const body = isObject(request.body) ? request.body : {};
    const { artist = "", title = "", text = "", ...rest } = body;
    const values = [artist, title, text];
    if (Object.keys(rest).length > 0 || !values.every((entry) => typeof entry === "string" && entry.length <= 128) || values.every((entry) => entry === "")) {
      return refuse(response, 400, "rejected");
    }
    const value = {
      artist: artist as string,
      title: title as string,
      text: (text as string) || [artist, title].filter((part) => part !== "").join(" - "),
    };
    if (!live.push(String(request.params.node_id), String(request.params.source_id), value, now())) return refuse(response, 404, "not_found");
    response.status(202).json({ accepted: true });
  });

  app.post("/api/v1/rds-live/preview", editors, json, (request, response) => {
    const body = isObject(request.body) ? request.body : {};
    const programme = parseProgramme(body.programme);
    if (programme === null || !Number.isInteger(body.at_ms) || (body.at_ms as number) < 0 || (body.at_ms as number) > 8_640_000_000_000 ||
      Object.keys(body).length !== 2) {
      return refuse(response, 400, "rejected");
    }
    const { slot, ps, radiotext, settings } = live.preview(programme, body.at_ms as number);
    response.json({ slot, ps, radiotext, settings });
  });

  app.post("/api/v1/rds-sources/test", editors, json, async (request, response) => {
    const body = isObject(request.body) ? request.body : {};
    const source = parseSource(body.source);
    const settings = body.settings === undefined ? emptyProgramme().settings : body.settings;
    const programme = parseProgramme({ ...emptyProgramme(), settings });
    if (source === null || programme === null || Object.keys(body).some((key) => key !== "source" && key !== "settings")) {
      return refuse(response, 400, "rejected");
    }
    note(request, response, "test rds source", source.id);
    try {
      const { value, composed } = await live.test(source, programme, now());
      response.json({ ok: true, value, ps: composed.ps, radiotext: composed.radiotext });
    } catch (error) {
      response.json({ ok: false, error: error instanceof SourceError ? error.message : "unreadable", ps: null, radiotext: null });
    }
  });
}
