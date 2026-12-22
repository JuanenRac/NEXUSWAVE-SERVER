// NEXUSWAVE-SERVER - the optional login of the read routes and of the event socket.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import { timingSafeEqual } from "node:crypto";
import type { IncomingMessage, Server } from "node:http";
import { isIP } from "node:net";
import { FailureLimiter } from "./limiter";

export const sameText = (a: string, b: string): boolean => {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
};

const CLIENT = Symbol("client address");
const plain = (address: string): string => address.replace(/^::ffff:/i, "");

/**
 * Behind a proxy of this machine every connection comes from the proxy. When its local address is configured, and only then and
 * only from it, the client is the one the proxy names in `x-real-ip`; anything else in that header is ignored.
 */
export function trustProxy(server: Server, proxy: string | null): void {
  if (proxy === null) return;
  const mark = (request: IncomingMessage): void => {
    const named = request.headers["x-real-ip"];
    if (plain(request.socket.remoteAddress ?? "") === proxy && typeof named === "string" && isIP(named) !== 0) {
      (request as IncomingMessage & { [CLIENT]?: string })[CLIENT] = plain(named);
    }
  };
  server.prependListener("request", mark);
  server.prependListener("upgrade", mark);
}

/** Whom the failed attempts are counted against and the audit log names. */
export const clientAddress = (request: IncomingMessage): string =>
  (request as IncomingMessage & { [CLIENT]?: string })[CLIENT] ?? request.socket.remoteAddress ?? "";

export type ReadVerdict = { status: 200 } | { status: 401 } | { status: 429; retryAfterS: number };

/**
 * Without a token every read is allowed, unless signing in is required. With one, a read needs "Bearer <token>". A wrong one counts against the address, in a
 * table of its own so that readers never lock the ingest; a request with no header is refused without counting, so that a client
 * that does not know about the login does not lock its address out.
 */
export class ReadGuard {
  /** `session` says whether the header is that of a signed in account; with `required` a read needs one or the read token. */
  constructor(
    private readonly token: string | null = null,
    private readonly limiter: FailureLimiter = new FailureLimiter(),
    private readonly session: (authorization: string | undefined) => boolean = () => false,
    private readonly required = false,
  ) {}

  check(authorization: string | undefined, client: string): ReadVerdict {
    if (this.token === null && !this.required) return { status: 200 };
    const waitMs = this.limiter.retryAfterMs(client);
    if (waitMs > 0) return { status: 429, retryAfterS: Math.ceil(waitMs / 1000) };
    if (authorization === undefined) return { status: 401 };
    if (this.session(authorization)) return { status: 200 };
    if (this.token === null || !sameText(authorization, `Bearer ${this.token}`)) {
      this.limiter.fail(client);
      return { status: 401 };
    }
    return { status: 200 };
  }
}
