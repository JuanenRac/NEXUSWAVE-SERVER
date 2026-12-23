// NEXUSWAVE-SERVER - the WebSocket that sends the node list.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import type { Server } from "node:http";
import { WebSocket, WebSocketServer } from "ws";
import { clientAddress, hostAllowed, ReadGuard } from "./access";

/** The clients only listen: a message from one of them has no use, so only a very small one is taken. */
export const EVENTS_MAX_PAYLOAD_BYTES = 1024;

/** Only same-machine or non-browser clients: a page of another origin must not read the state. */
export function mayReadEvents(url: string | undefined, origin: string | undefined, host: string | undefined): boolean {
  if (url !== "/api/v1/events") return false;
  if (origin === undefined) return true;
  try {
    return new URL(origin).host === host;
  } catch {
    // "null" (a sandboxed or local page) and anything else that is not an address
    return false;
  }
}

export interface EventsProtection {
  /** True: the login of each client is looked at again before anything is sent to it. */
  recheck?: boolean;
  /** As for the routes: the configured host name, or null when `Host` is not checked. */
  ownHost?: string | null;
}

/** Serves /api/v1/events on the HTTP server and returns the function that sends the state to every client. */
export function attachEvents(
  server: Server,
  state: () => string,
  maxClients: number,
  reads: ReadGuard = new ReadGuard(),
  { recheck = true, ownHost = null }: EventsProtection = {},
): () => void {
  const sockets = new WebSocketServer({ noServer: true, maxPayload: EVENTS_MAX_PAYLOAD_BYTES });
  const logins = new WeakMap<WebSocket, string | undefined>();
  server.on("upgrade", (request, socket, head) => {
    // Without a listener, a connection reset here would end the process.
    socket.on("error", () => socket.destroy());
    if (
      !mayReadEvents(request.url, request.headers.origin, request.headers.host) ||
      (ownHost !== null && !hostAllowed(request.headers.host, ownHost)) ||
      sockets.clients.size >= maxClients
    ) {
      socket.destroy();
      return;
    }
    // The event socket sends the same node list as the read route, so it asks for the same token.
    if (reads.check(request.headers.authorization, clientAddress(request)).status !== 200) {
      socket.destroy();
      return;
    }
    sockets.handleUpgrade(request, socket, head, (client) => {
      // An oversized or malformed frame is an "error" event: it ends this client only.
      client.on("error", () => client.terminate());
      logins.set(client, request.headers.authorization);
      client.send(state());
    });
  });
  return () => {
    for (const client of sockets.clients) {
      if (client.readyState !== WebSocket.OPEN) continue;
      // Signed out, removed, expired or restored since the socket opened: it gets nothing more.
      if (recheck && !reads.stillAllows(logins.get(client))) client.close(1008);
      else client.send(state());
    }
  };
}
