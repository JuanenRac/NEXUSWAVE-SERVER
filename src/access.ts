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

/** Sent with every answer of the API: nothing of it is a page, is to be kept by a cache or is to be read as another type. */
export const API_HEADERS = {
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "no-referrer",
  "content-security-policy": "default-src 'none'; frame-ancestors 'none'",
  "cache-control": "no-store",
};

/**
 * Whether the `Host` of a request can be this server on its own machine: an address, "localhost" or the configured name.
 * A page of another site that gets its own name to resolve to this machine sends that name, and is refused. Without the
 * header there is no browser behind the request.
 */
export function hostAllowed(host: string | undefined, own: string): boolean {
  if (host === undefined) return true;
  let name: string;
  try {
    name = new URL(`http://${host}`).hostname;
  } catch {
    return false;
  }
  if (isIP(name.replace(/^\[(.*)\]$/, "$1")) !== 0) return true;
  return name === "localhost" || name.endsWith(".localhost") || name === own.toLowerCase();
}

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
    private readonly session: (authorization: string | undefined, use: boolean) => boolean = () => false,
    private readonly required = false,
  ) {}

  /**
   * Whether a header that was accepted before still is, for an event socket that stays open. Nothing is counted and a session
   * is not marked as used: a socket that only listens does not keep it alive.
   */
  stillAllows(authorization: string | undefined): boolean {
    if (this.token === null && !this.required) return true;
    if (authorization === undefined) return false;
    return this.session(authorization, false) || (this.token !== null && sameText(authorization, `Bearer ${this.token}`));
  }

  check(authorization: string | undefined, client: string): ReadVerdict {
    if (this.token === null && !this.required) return { status: 200 };
    const waitMs = this.limiter.retryAfterMs(client);
    if (waitMs > 0) return { status: 429, retryAfterS: Math.ceil(waitMs / 1000) };
    if (authorization === undefined) return { status: 401 };
    if (this.session(authorization, true)) return { status: 200 };
    if (this.token === null || !sameText(authorization, `Bearer ${this.token}`)) {
      this.limiter.fail(client);
      return { status: 401 };
    }
    return { status: 200 };
  }
}
