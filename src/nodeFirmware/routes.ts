// NEXUSWAVE-SERVER - the routes of the firmware of the nodes. Off from the factory; only an administrator stages and sends.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import express, { type Express, type Request, type Response } from "express";
import { address, allow, type Accounts } from "../accounts/guard";
import type { FailureLimiter } from "../limiter";
import type { Reply } from "../maintenance/engine";
import { SIGNATURE_HEADER } from "../maintenance/service";
import { MAX_IMAGE_BYTES } from "./image";
import type { NodeFirmware } from "./service";

export interface NodeFirmwareRoutes {
  /** Null: sending firmware to nodes is switched off. */
  firmware: NodeFirmware | null;
  accounts: Accounts;
  adminToken: string | null;
  limiter: FailureLimiter;
}

const OFF: Reply = { status: 403, body: { error: "node_firmware_off" } };

export function registerNodeFirmwareRoutes(app: Express, { firmware, accounts, adminToken, limiter }: NodeFirmwareRoutes): void {
  const admin = allow(accounts, adminToken, limiter, "admin");
  const looks = allow(accounts, adminToken, limiter, "admin", "technician");
  const fields = (request: Request): Record<string, unknown> =>
    typeof request.body === "object" && request.body !== null ? (request.body as Record<string, unknown>) : {};

  /** The address and the password of the node are never written down: only who, which node and how it went. */
  const answer = (response: Response, request: Request, what: string, reply: Reply, target?: string): void => {
    accounts.audit.write({ actor: response.locals.actor as string, address: address(request), action: `node firmware ${what}`, status: reply.status, target });
    response.status(reply.status).json(reply.body);
  };

  app.get("/api/v1/node-firmware", looks, (_request, response) => {
    response.json(firmware === null ? { enabled: false } : firmware.status().body);
  });
  app.post("/api/v1/node-firmware/image", admin, express.raw({ type: "application/octet-stream", limit: MAX_IMAGE_BYTES }), (request, response) => {
    const signature = Buffer.from(String(request.headers[SIGNATURE_HEADER] ?? "").slice(0, 4096), "base64").toString("utf8");
    const image = Buffer.isBuffer(request.body) ? request.body : Buffer.alloc(0);
    answer(response, request, "image", firmware === null ? OFF : firmware.upload(signature, image));
  });
  app.post("/api/v1/node-firmware/send", admin, express.json({ limit: 4096 }), (request, response) => {
    const body = fields(request);
    const reply = firmware === null ? OFF : firmware.send(body);
    answer(response, request, "send", reply, reply.status === 202 ? String(body.node_id) : undefined);
  });
}
