// NEXUSWAVE-SERVER - a small SMTP client for the notices: TLS or STARTTLS, a login and one message with its files.
// What the other side answers is never kept or shown: a failure is one of a few words.
// Copyright (C) 2026 JuanenRac (Electro Hobby 3D) <electrohobby3d@gmail.com>. GPL-3.0-or-later.

import { randomBytes } from "node:crypto";
import { connect as plainConnect, type Socket } from "node:net";
import { connect as tlsConnect, type TLSSocket } from "node:tls";

export type MailSecurity = "tls" | "starttls" | "none";
export type DeliveryError = "unreachable" | "tls" | "auth" | "refused" | "timeout";

export class NoticeError extends Error {
  constructor(readonly code: DeliveryError) {
    super(code);
  }
}

export interface NoticeFile {
  name: string;
  data: Buffer;
}

export interface Notice {
  subject: string;
  text: string;
  files: NoticeFile[];
}

export interface MailServer {
  host: string;
  port: number;
  security: MailSecurity;
  user: string;
  password: string;
}

export interface Envelope {
  from: string;
  to: string[];
}

export interface MailOptions {
  timeoutMs?: number;
  /** Another authority, for the tests. */
  ca?: string;
}

const lines76 = (text: string): string => text.replace(/.{1,76}/g, "$&\r\n");
const word = (text: string): string => (/^[ -~]*$/.test(text) ? text : `=?utf-8?B?${Buffer.from(text, "utf8").toString("base64")}?=`);
const TYPES: Record<string, string> = { pdf: "application/pdf", csv: "text/csv; charset=utf-8", json: "application/json" };

/** The message as it goes after DATA. Every body is base64, so no line can begin with a dot. */
export function mimeMessage(envelope: Envelope, notice: Notice, nowMs: number): string {
  const boundary = `nw-${randomBytes(12).toString("hex")}`;
  const domain = envelope.from.slice(envelope.from.indexOf("@") + 1);
  const parts = [
    `Content-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${lines76(Buffer.from(notice.text, "utf8").toString("base64"))}`,
    ...notice.files.map(
      (file) =>
        `Content-Type: ${TYPES[file.name.slice(file.name.lastIndexOf(".") + 1)] ?? "application/octet-stream"}\r\n` +
        `Content-Disposition: attachment; filename="${file.name}"\r\nContent-Transfer-Encoding: base64\r\n\r\n${lines76(file.data.toString("base64"))}`,
    ),
  ];
  return (
    `From: ${envelope.from}\r\nTo: ${envelope.to.join(", ")}\r\nSubject: ${word(notice.subject)}\r\n` +
    `Date: ${new Date(nowMs).toUTCString().replace("GMT", "+0000")}\r\nMessage-ID: <${randomBytes(16).toString("hex")}@${domain}>\r\n` +
    `MIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary="${boundary}"\r\n\r\n` +
    parts.map((part) => `--${boundary}\r\n${part}`).join("") +
    `--${boundary}--\r\n`
  );
}

/** Reads the answers of one socket, one at a time. */
class Answers {
  private buffer = "";
  private waiting: ((code: number | null, lines: string[]) => void) | null = null;
  private lines: string[] = [];
  private closed = false;

  private readonly onData = (data: Buffer): void => {
    this.buffer += data.toString("latin1");
    if (this.buffer.length > 65_536) this.end();
    this.take();
  };
  private readonly end = (): void => {
    this.closed = true;
    this.waiting?.(null, []);
    this.waiting = null;
  };

  constructor(private readonly socket: Socket) {
    socket.on("data", this.onData);
    socket.on("close", this.end);
    socket.on("error", this.end);
  }

  detach(): void {
    this.socket.off("data", this.onData);
    this.socket.off("close", this.end);
  }

  private take(): void {
    while (this.waiting !== null) {
      const at = this.buffer.indexOf("\n");
      if (at < 0) return;
      const line = this.buffer.slice(0, at).replace(/\r$/, "");
      this.buffer = this.buffer.slice(at + 1);
      this.lines.push(line.slice(4));
      if (/^[0-9]{3}-/.test(line)) continue;
      const done = this.waiting;
      this.waiting = null;
      done(/^[0-9]{3}/.test(line) ? Number(line.slice(0, 3)) : null, this.lines.splice(0));
    }
  }

  next(): Promise<{ code: number; lines: string[] }> {
    return new Promise((resolve, reject) => {
      if (this.closed) return reject(new NoticeError("unreachable"));
      this.waiting = (code, lines) => (code === null ? reject(new NoticeError("unreachable")) : resolve({ code, lines }));
      this.take();
    });
  }
}

const connected = (socket: Socket, event: "connect" | "secureConnect", failure: DeliveryError): Promise<void> =>
  new Promise((resolve, reject) => {
    socket.once(event, () => resolve());
    socket.once("error", () => reject(new NoticeError(failure)));
  });

export async function sendMail(server: MailServer, envelope: Envelope, notice: Notice, options: MailOptions = {}): Promise<void> {
  const { timeoutMs = 20_000, ca } = options;
  const open: Socket[] = [];
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    for (const socket of open) socket.destroy();
  }, timeoutMs);
  const secure = (socket?: Socket): TLSSocket => {
    const servername = /^[0-9.]+$|:/.test(server.host) ? undefined : server.host;
    const made = tlsConnect({ ...(socket === undefined ? { host: server.host, port: server.port } : { socket, host: server.host }), servername, ca, minVersion: "TLSv1.2" });
    open.push(made);
    return made;
  };
  try {
    let socket: Socket;
    if (server.security === "tls") {
      socket = secure();
      await connected(socket, "secureConnect", "tls");
    } else {
      socket = plainConnect({ host: server.host, port: server.port });
      open.push(socket);
      await connected(socket, "connect", "unreachable");
    }
    let answers = new Answers(socket);
    const say = async (line: string | null, want: number[], failure: DeliveryError = "refused"): Promise<string[]> => {
      if (line !== null) socket.write(`${line}\r\n`);
      const answer = await answers.next();
      if (!want.includes(answer.code)) throw new NoticeError(failure);
      return answer.lines;
    };
    await say(null, [220]);
    let offered = await say("EHLO nexuswave", [250]);
    if (server.security === "starttls") {
      // Never goes on in clear when the server does not offer it.
      if (!offered.some((line) => line.toUpperCase() === "STARTTLS")) throw new NoticeError("tls");
      await say("STARTTLS", [220], "tls");
      answers.detach();
      socket = secure(socket);
      await connected(socket, "secureConnect", "tls");
      answers = new Answers(socket);
      offered = await say("EHLO nexuswave", [250]);
    }
    if (server.user !== "") {
      await say(`AUTH PLAIN ${Buffer.from(`\0${server.user}\0${server.password}`, "utf8").toString("base64")}`, [235], "auth");
    }
    await say(`MAIL FROM:<${envelope.from}>`, [250]);
    for (const to of envelope.to) await say(`RCPT TO:<${to}>`, [250, 251]);
    await say("DATA", [354]);
    await say(`${mimeMessage(envelope, notice, Date.now())}.`, [250]);
    socket.write("QUIT\r\n");
    socket.end();
  } catch (error) {
    if (timedOut) throw new NoticeError("timeout");
    throw error instanceof NoticeError ? error : new NoticeError("unreachable");
  } finally {
    clearTimeout(timer);
    for (const socket of open) socket.destroy();
  }
}
