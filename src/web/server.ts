// NEXUSWAVE-SERVER - the HTTPS front of an installation: the files of Studio and, behind them, the API and the event socket of the server.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { request as httpRequest, type IncomingMessage, type OutgoingHttpHeaders, type ServerResponse } from "node:http";
import { createServer, type Server } from "node:https";
import { extname, join, resolve, sep } from "node:path";
import type { Readable } from "node:stream";

export interface WebOptions {
  cert: string | Buffer;
  key: string | Buffer;
  /** The folder with index.html. It may sit behind a link that an update moves, so it is looked up at every request. */
  root: string;
  /** The server, over plain HTTP on this machine. */
  upstream: URL;
  /**
   * The local address the connections to the server come from. An address of its own (127.0.0.2) keeps the failed tokens of
   * the network apart from those of the programs of this machine, which the server counts per address.
   */
  sourceAddress?: string;
}

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json", ".webmanifest": "application/manifest+json", ".svg": "image/svg+xml",
  ".png": "image/png", ".ico": "image/x-icon", ".woff2": "font/woff2",
};

// No Strict-Transport-Security: it covers every port of the host name, and other programs of the machine may answer in plain HTTP.
const SECURITY = {
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "no-referrer",
  "content-security-policy": "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'",
};

const forServer = (path: string): boolean => path === "/healthz" || path === "/api" || path.startsWith("/api/");

function answer(response: ServerResponse, status: number, text: string): void {
  response.writeHead(status, { ...SECURITY, "content-type": "text/plain; charset=utf-8" });
  response.end(`${text}\n`);
}

/** Not pipeline(): on a connection that is kept open it leaves its listeners on the socket, one more for every answer. */
function send(source: Readable, response: ServerResponse): void {
  source.on("error", () => response.destroy());
  response.on("close", () => source.destroy());
  source.pipe(response);
}

/** The file of Studio for a path; the index for a path that names no file; null for a path that must not be served. */
export async function studioFile(root: string, path: string): Promise<string | null> {
  let decoded: string;
  try {
    decoded = decodeURIComponent(path);
  } catch {
    return null;
  }
  if (decoded.includes("\0") || decoded.includes("\\") || decoded.split("/").includes("..")) return null;
  const base = resolve(root);
  const wanted = join(base, decoded);
  if (wanted !== base) {
    // Everything read below the root has passed this check, the folder itself is never looked up by the request.
    if (!wanted.startsWith(base + sep)) return null;
    if (await isFile(wanted)) return wanted;
  }
  const index = join(base, "index.html");
  return (await isFile(index)) ? index : null;
}

async function isFile(file: string): Promise<boolean> {
  try {
    return (await stat(file)).isFile();
  } catch {
    return false;
  }
}

export function webServer(options: WebOptions): Server {
  const { upstream, sourceAddress } = options;
  const toServer = (incoming: IncomingMessage) => {
    // Whatever the client sent in these headers is replaced: the server believes this front about them.
    const client = (incoming.socket.remoteAddress ?? "").replace(/^::ffff:/i, "");
    const headers: OutgoingHttpHeaders = { ...incoming.headers, "x-forwarded-proto": "https", "x-real-ip": client };
    return httpRequest({
      host: upstream.hostname, port: upstream.port || 80, method: incoming.method, path: incoming.url, headers,
      localAddress: sourceAddress, timeout: 200_000,
    });
  };
  const server = createServer({ cert: options.cert, key: options.key }, (incoming, outgoing) => {
    const path = (incoming.url ?? "/").split("?")[0];
    if (forServer(path)) {
      const forwarded = toServer(incoming);
      forwarded.on("response", (reply) => {
        outgoing.writeHead(reply.statusCode ?? 502, reply.headers);
        send(reply, outgoing);
      });
      forwarded.on("timeout", () => forwarded.destroy(new Error("timeout")));
      forwarded.on("error", () => {
        if (outgoing.headersSent) outgoing.destroy();
        else answer(outgoing, 502, "the server does not answer");
      });
      incoming.pipe(forwarded);
      return;
    }
    if (incoming.method !== "GET" && incoming.method !== "HEAD") {
      answer(outgoing, 405, "method not allowed");
      return;
    }
    void studioFile(options.root, path).then((file) => {
      if (file === null) {
        answer(outgoing, 404, "not found");
        return;
      }
      const type = TYPES[extname(file)] ?? "application/octet-stream";
      // The files of a build carry their hash in the name; the index is what changes with an update.
      const cache = type.startsWith("text/html") ? "no-cache" : "max-age=3600";
      outgoing.writeHead(200, { ...SECURITY, "content-type": type, "cache-control": cache });
      if (incoming.method === "HEAD") outgoing.end();
      else send(createReadStream(file), outgoing);
    });
  });
  // The WebSocket of the events: the request goes on as it came, and from the answer on the bytes pass both ways.
  server.on("upgrade", (incoming, socket, head) => {
    socket.on("error", () => socket.destroy());
    if (!forServer((incoming.url ?? "/").split("?")[0])) {
      socket.destroy();
      return;
    }
    const forwarded = toServer(incoming);
    forwarded.on("upgrade", (reply, other, otherHead) => {
      other.on("error", () => socket.destroy());
      let text = "HTTP/1.1 101 Switching Protocols\r\n";
      for (let i = 0; i < reply.rawHeaders.length; i += 2) text += `${reply.rawHeaders[i]}: ${reply.rawHeaders[i + 1]}\r\n`;
      socket.write(`${text}\r\n`);
      if (otherHead.length > 0) socket.write(otherHead);
      if (head.length > 0) other.write(head);
      // An event socket is silent for as long as nothing changes.
      other.setTimeout(0);
      other.on("close", () => socket.destroy());
      socket.on("close", () => other.destroy());
      other.pipe(socket);
      socket.pipe(other);
    });
    forwarded.on("response", () => socket.destroy());
    forwarded.on("timeout", () => forwarded.destroy(new Error("timeout")));
    forwarded.on("error", () => socket.destroy());
    socket.on("close", () => forwarded.destroy());
    forwarded.end();
  });
  return server;
}
