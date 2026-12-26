// NEXUSWAVE-SERVER - the helper's side of the local socket and the server's client of it.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.
//
// The socket is a file only root and the group of the server can open: that is who may ask. It is not a network port.

import { createServer, request, type IncomingMessage, type Server } from "node:http";
import { Readable } from "node:stream";
import type { Reply, UpdateBackend } from "./engine";
import type { SystemBackend } from "./system";

export const SIGNATURE_HEADER = "x-nexuswave-signature";

async function readBody(incoming: IncomingMessage, limit: number): Promise<Record<string, unknown>> {
  let text = "";
  for await (const chunk of incoming) {
    text += chunk;
    if (text.length > limit) return {};
  }
  try {
    const data = JSON.parse(text) as unknown;
    return typeof data === "object" && data !== null ? (data as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function helperServer(engine: UpdateBackend, system?: SystemBackend): Server {
  return createServer((incoming, outgoing) => {
    const url = new URL(incoming.url ?? "/", "http://helper");
    const answer = (reply: Reply): void => {
      outgoing.writeHead(reply.status, { "content-type": "application/json", connection: "close" });
      outgoing.end(JSON.stringify(reply.body));
    };
    const work = async (): Promise<Reply> => {
      const route = `${incoming.method} ${url.pathname}`;
      if (route === "GET /status") return engine.status();
      if (route === "POST /package") {
        const signature = Buffer.from(String(incoming.headers[SIGNATURE_HEADER] ?? ""), "base64").toString("utf8");
        return engine.upload(url.searchParams.get("component"), signature, incoming);
      }
      if (route === "GET /system" && system !== undefined) return system.systemStatus();
      const body = await readBody(incoming, 4096);
      if (route === "POST /system/check" && system !== undefined) return system.systemCheck();
      if (route === "POST /system/upgrade" && system !== undefined) return system.systemUpgrade(body.digest, body.confirm);
      if (route === "POST /check") return engine.check(body.component);
      if (route === "POST /apply") return engine.apply(body.plan, body.confirm);
      if (route === "POST /rollback") return engine.rollback(body.component, body.confirm);
      return { status: 404, body: { error: "not_found" } };
    };
    work().then(answer, (error: unknown) => {
      console.error(error);
      answer({ status: 500, body: { error: "failed" } });
    });
  });
}

const UNAVAILABLE: Reply = { status: 503, body: { error: "helper_unavailable" } };

export class HelperClient implements UpdateBackend, SystemBackend {
  constructor(private readonly socketPath: string) {}

  private call(method: string, path: string, headers: Record<string, string> = {}, body: Readable | string = ""): Promise<Reply> {
    return new Promise((resolve) => {
      const outgoing = request({ socketPath: this.socketPath, method, path, headers, timeout: 180_000 }, (response) => {
        let text = "";
        response.setEncoding("utf8");
        response.on("data", (chunk) => (text += chunk));
        response.on("error", () => resolve(UNAVAILABLE));
        response.on("end", () => {
          try {
            resolve({ status: response.statusCode ?? 502, body: JSON.parse(text) as unknown });
          } catch {
            resolve(UNAVAILABLE);
          }
        });
      });
      outgoing.on("timeout", () => outgoing.destroy(new Error("timeout")));
      // A helper that refuses early closes while the file is still being sent: its answer, if it came, has already resolved.
      outgoing.on("error", () => setImmediate(() => resolve(UNAVAILABLE)));
      if (typeof body === "string") outgoing.end(body);
      else body.pipe(outgoing);
    });
  }

  private json(path: string, data: unknown): Promise<Reply> {
    return this.call("POST", path, { "content-type": "application/json" }, JSON.stringify(data));
  }

  status(): Promise<Reply> {
    return this.call("GET", "/status");
  }

  /** A helper older than these routes answers that it does not know them: the same as switched off. */
  async systemStatus(): Promise<Reply> {
    const reply = await this.call("GET", "/system");
    return reply.status === 404 ? { status: 200, body: { enabled: false } } : reply;
  }

  systemCheck(): Promise<Reply> {
    return this.json("/system/check", {});
  }

  systemUpgrade(digest: unknown, confirm: unknown): Promise<Reply> {
    return this.json("/system/upgrade", { digest, confirm });
  }

  check(component: unknown): Promise<Reply> {
    return this.json("/check", { component });
  }

  upload(component: unknown, signatureText: string, body: Readable): Promise<Reply> {
    const headers = { "content-type": "application/octet-stream", [SIGNATURE_HEADER]: Buffer.from(signatureText).toString("base64") };
    return this.call("POST", `/package?component=${encodeURIComponent(String(component))}`, headers, body);
  }

  apply(plan: unknown, confirm: unknown): Promise<Reply> {
    return this.json("/apply", { plan, confirm });
  }

  rollback(component: unknown, confirm: unknown): Promise<Reply> {
    return this.json("/rollback", { component, confirm });
  }
}
