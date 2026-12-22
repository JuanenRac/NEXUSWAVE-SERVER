// NEXUSWAVE-SERVER - HTTP routes.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import express, { type Express, type NextFunction, type Request, type Response } from "express";
import { timingSafeEqual } from "node:crypto";
import { parseEnvelope } from "./contracts";
import { noChain, type ChainSource } from "./chain";
import type { NodeRegistry } from "./registry";
import packageInfo from "../package.json" with { type: "json" };

const sameText = (a: string, b: string): boolean => {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
};

export function createApp(registry: NodeRegistry, ingestToken: string | null, onChange: () => void = () => {}, chain: ChainSource = noChain): Express {
  const app = express();
  app.disable("x-powered-by");
  app.get("/healthz", (_request, response) => {
    response.json({ status: "ok" });
  });
  app.get("/api/v1/info", (_request, response) => {
    response.json({ name: packageInfo.name, version: packageInfo.version });
  });
  app.get("/api/v1/nodes", (_request, response) => {
    response.json({ nodes: registry.list(Date.now()) });
  });
  app.get("/api/v1/chain", (_request, response) => {
    response.json(chain(Date.now()));
  });
  app.post("/api/v1/messages", express.json({ limit: "64kb" }), (request, response) => {
    if (ingestToken === null) {
      response.status(503).json({ error: "ingest_disabled" });
      return;
    }
    if (!sameText(request.headers.authorization ?? "", `Bearer ${ingestToken}`)) {
      response.status(401).json({ error: "unauthorized" });
      return;
    }
    const message = parseEnvelope(request.body);
    if (message === null || !registry.record(message, Date.now())) {
      response.status(400).json({ error: "rejected" });
      return;
    }
    onChange();
    response.status(202).json({ accepted: message.msg_id });
  });
  // The errors of the body parser, with the typed codes of the contract.
  app.use((error: { type?: string }, _request: Request, response: Response, next: NextFunction) => {
    if (error.type === "entity.too.large") {
      response.status(413).json({ error: "payload_too_large" });
    } else if (error.type === "entity.parse.failed") {
      response.status(400).json({ error: "invalid_json" });
    } else {
      next(error);
    }
  });
  return app;
}
