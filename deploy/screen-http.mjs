// NEXUSWAVE - plain HTTP for the screen (NEXUSWAVE-HMI-LOCAL), which does not speak HTTPS. Off unless update.py --screen-http
// installs it. Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.
//
// It answers only addresses of the local network, only the routes the screen uses, and nothing a web page of another site
// sends (a request with Origin). The read token and the password of a person who signs in on the screen cross the network in
// clear: use it on a trusted network only. No dependencies.
import { createServer, request as httpRequest } from "node:http";

const env = process.env;
const port = Number(env.NEXUSWAVE_SCREEN_PORT || "18544");
const host = env.NEXUSWAVE_SCREEN_HOST || "0.0.0.0";
const upstream = new URL(env.NEXUSWAVE_SCREEN_UPSTREAM || "http://127.0.0.1:18190");
// The address the server trusts to say who the client is, as the HTTPS front uses it.
const source = env.NEXUSWAVE_SCREEN_SOURCE || "127.0.0.2";
const BODY_MAX = 16 * 1024;

const READS = new Set(["/healthz", "/api/v1/info", "/api/v1/chain", "/api/v1/chain?detail=meters", "/api/v1/nodes", "/api/v1/alarms", "/api/v1/commands", "/api/v1/system"]);
const WRITES = new Set(["/api/v1/login", "/api/v1/logout", "/api/v1/alarms/acknowledge"]);
const ORDER = /^\/api\/v1\/nodes\/[a-z0-9][a-z0-9-]{0,62}\/commands$/;

/** Private, link-local and loopback addresses. */
const local = (address) =>
  /^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2[0-9]|3[01])\.)/.test(address) || address === "::1" || /^(fe80|f[cd][0-9a-f]{2}):/i.test(address);

function answer(response, status, error) {
  response.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  response.end(`${JSON.stringify({ error })}\n`);
}

const server = createServer((incoming, outgoing) => {
  const client = (incoming.socket.remoteAddress ?? "").replace(/^::ffff:/i, "");
  if (!local(client)) return answer(outgoing, 403, "local_network_only");
  if (incoming.headers.origin !== undefined) return answer(outgoing, 403, "forbidden");
  const path = incoming.url ?? "";
  const allowed = incoming.method === "GET" ? READS.has(path) : incoming.method === "POST" && (WRITES.has(path) || ORDER.test(path));
  if (!allowed) return answer(outgoing, 404, "not_found");
  const length = Number(incoming.headers["content-length"] ?? "0");
  if (incoming.headers["transfer-encoding"] !== undefined || !(length >= 0 && length <= BODY_MAX)) return answer(outgoing, 413, "too_large");
  const headers = { "x-forwarded-proto": "http", "x-real-ip": client };
  for (const name of ["authorization", "content-type", "content-length"]) {
    if (incoming.headers[name] !== undefined) headers[name] = incoming.headers[name];
  }
  const forwarded = httpRequest({
    host: upstream.hostname, port: upstream.port || 80, method: incoming.method, path, headers, localAddress: source, timeout: 30_000,
  });
  forwarded.on("response", (reply) => {
    outgoing.writeHead(reply.statusCode ?? 502, reply.headers);
    reply.on("error", () => outgoing.destroy());
    reply.pipe(outgoing);
  });
  forwarded.on("timeout", () => forwarded.destroy(new Error("timeout")));
  forwarded.on("error", () => (outgoing.headersSent ? outgoing.destroy() : answer(outgoing, 502, "no_server")));
  incoming.pipe(forwarded);
});
server.headersTimeout = 10_000;
server.requestTimeout = 15_000;
server.maxConnections = 16;
server.listen(port, host, () =>
  console.log(`NEXUSWAVE screen: plain HTTP on ${host}:${server.address().port}, local network only; the token and passwords travel in clear`));
