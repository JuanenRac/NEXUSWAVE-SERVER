// NEXUSWAVE-SERVER - hands a signed image to a node through its web panel (HTTPS, the panel password).
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.
//
// A node makes its own certificate, so no authority knows it: that certificate is the only one trusted for the connection,
// and it must be the one with the SHA-256 the node prints on its serial port. Nothing, the password included, is written to a
// connection that shows another one.

import { createHash } from "node:crypto";
import { request } from "node:http";
import { connect, type TLSSocket } from "node:tls";
import { Rejected } from "../maintenance/package";

export interface Target {
  host: string;
  port: number;
  /** SHA-256 of the certificate of the node, 64 hexadecimal digits. */
  fingerprint: string;
  /** The certificate of the node itself (PEM). */
  certificate: string;
  password: string;
}

export type SendImage = (target: Target, image: Buffer, signatureLine: string) => Promise<void>;

const CONNECT_MS = 15_000;
const ANSWER_MS = 180_000;

function pinned(target: Target): Promise<TLSSocket> {
  return new Promise((resolve, reject) => {
    const socket = connect({
      host: target.host,
      port: target.port,
      minVersion: "TLSv1.2",
      ca: target.certificate,
      // The certificate of a node names the node, not an address: what counts is that it is the expected one.
      checkServerIdentity: (_host, peer) =>
        createHash("sha256").update(peer.raw).digest("hex") === target.fingerprint ? undefined : new Error("ERR_CERT_OTHER"),
    });
    socket.setTimeout(CONNECT_MS, () => socket.destroy(new Error("timeout")));
    socket.once("error", (error: NodeJS.ErrnoException) =>
      reject(new Rejected(/CERT|SIGNATURE/.test(`${error.code} ${error.message}`) ? "wrong_certificate" : "unreachable", 502)));
    socket.once("secureConnect", () => {
      socket.setTimeout(ANSWER_MS);
      resolve(socket);
    });
  });
}

interface Answer {
  status: number;
  cookie: string;
  data: Record<string, unknown>;
}

async function post(target: Target, path: string, headers: Record<string, string>, body: Buffer): Promise<Answer> {
  const socket = await pinned(target);
  return new Promise((resolve, reject) => {
    const failed = () => {
      socket.destroy();
      reject(new Rejected("no_answer", 502));
    };
    const outgoing = request({
      host: target.host, port: target.port, method: "POST", path, createConnection: () => socket,
      headers: { ...headers, "content-length": String(body.length), connection: "close" },
    }, (response) => {
      let text = "";
      response.setEncoding("utf8");
      response.on("data", (chunk: string) => {
        text += chunk;
        if (text.length > 4096) failed();
      });
      response.on("error", failed);
      response.on("end", () => {
        let data: unknown;
        try {
          data = JSON.parse(text);
        } catch {
          data = null;
        }
        socket.destroy();
        resolve({
          status: response.statusCode ?? 0,
          cookie: String(response.headers["set-cookie"]?.[0] ?? "").split(";")[0],
          data: typeof data === "object" && data !== null ? (data as Record<string, unknown>) : {},
        });
      });
    });
    socket.on("timeout", failed);
    // A node that refuses closes while the image is still on its way: its answer, if it came, has already resolved.
    outgoing.on("error", () => setImmediate(failed));
    outgoing.end(body);
  });
}

/** A short word of the node, safe to keep and to show. */
const word = (value: unknown): string => (typeof value === "string" && /^[a-z_]{1,40}$/.test(value) ? value : "");

export const sendThroughPanel: SendImage = async (target, image, signatureLine) => {
  const login = await post(target, "/api/login", { "content-type": "application/json" }, Buffer.from(JSON.stringify({ password: target.password })));
  if (login.status !== 200 || login.cookie === "") throw new Rejected(`node_${word(login.data.error) || "sign_in_refused"}`, 502);
  const answer = await post(target, "/api/update", {
    "content-type": "application/octet-stream", cookie: login.cookie, "x-update-signature": signatureLine,
  }, image);
  if (answer.status !== 200) throw new Rejected(`node_${word(answer.data.reason) || word(answer.data.error) || "refused"}`, 502);
};
